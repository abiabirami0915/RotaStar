import React, { useEffect, useMemo, useState } from "react";
import { db } from "../firebase/firebase";
import {
  collection,
  onSnapshot,
  writeBatch,
  doc,
  serverTimestamp,
  increment,
} from "firebase/firestore";
import { useAuth } from "../AuthContext";
import {
  ShieldCheck,
  PlusCircle,
  MinusCircle,
  AlertCircle,
  CheckCircle2,
  History,
  ArrowLeft,
  Loader2,
  Search,
  Users,
  CheckSquare,
  Square,
} from "lucide-react";
import { useNavigate } from "react-router-dom";

const DEFAULT_CATEGORIES = [
  { name: "Club Meeting", points: 25 },
  { name: "Club Service Offline", points: 25 },
  { name: "Community Service", points: 25 },
  { name: "Professional Development", points: 25 },
  { name: "International Service", points: 25 },
  { name: "Rotary Event", points: 50 },
  { name: "DRC", points: 75 },
  { name: "Assembly", points: 100 },
  { name: "Event Chair / Secretary", points: 50 },
  { name: "Special Recognition", points: 20 },
  { name: "Custom / Penalty", points: 0 },
];

const MAX_MEMBERS_PER_BATCH = 166;

export default function AdminPoints() {
  const { userData, currentUser } = useAuth();
  const navigate = useNavigate();

  const [members, setMembers] = useState([]);
  const [selectedMemberIds, setSelectedMemberIds] = useState([]);
  const [search, setSearch] = useState("");
  const [actionType, setActionType] = useState("award");
  const [pointsMode, setPointsMode] = useState("same");

  const [eventName, setEventName] = useState("");
  const [category, setCategory] = useState("Club Meeting");
  const [pointsAmount, setPointsAmount] = useState(25);
  const [customPoints, setCustomPoints] = useState({});
  const [reason, setReason] = useState("");

  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState({
    type: "",
    text: "",
  });

  // Fetch members from Firestore
  useEffect(() => {
    const unsubscribe = onSnapshot(
      collection(db, "users"),
      (snapshot) => {
        const memberList = snapshot.docs
          .map((docSnap) => ({
            id: docSnap.id,
            ...docSnap.data(),
          }))
          .sort((a, b) =>
            (a.name || "").localeCompare(b.name || "")
          );

        setMembers(memberList);
      },
      (error) => {
        console.error("Error fetching members:", error);
        setStatusMessage({
          type: "error",
          text: "Unable to load members list.",
        });
      }
    );

    return () => unsubscribe();
  }, []);

  // Search and filter members
  const filteredMembers = useMemo(() => {
    const term = search.trim().toLowerCase();

    if (!term) return members;

    return members.filter((member) =>
      [member.name, member.email, member.role].some(
        (value) =>
          (value || "").toLowerCase().includes(term)
      )
    );
  }, [members, search]);

  // Selected members
  const selectedMembers = useMemo(
    () =>
      members.filter((member) =>
        selectedMemberIds.includes(member.id)
      ),
    [members, selectedMemberIds]
  );

  const allFilteredSelected =
    filteredMembers.length > 0 &&
    filteredMembers.every((member) =>
      selectedMemberIds.includes(member.id)
    );

  // Get points for each member
  const pointsForMember = (memberId) => {
    const raw =
      pointsMode === "same"
        ? pointsAmount
        : customPoints[memberId];

    const value = Number(raw);

    return Number.isFinite(value) && value > 0
      ? value
      : 0;
  };

  // Calculate total points
  const totalPoints = selectedMembers.reduce(
    (sum, member) =>
      sum + pointsForMember(member.id),
    0
  );

  // Category selection
  const handleCategoryChange = (categoryName) => {
    setCategory(categoryName);

    const selected = DEFAULT_CATEGORIES.find(
      (item) => item.name === categoryName
    );

    if (selected && selected.points > 0) {
      setPointsAmount(selected.points);
      setCustomPoints({});
    } else {
      setPointsAmount("");
    }
  };

  // Select or deselect one member
  const toggleMember = (memberId) => {
    setSelectedMemberIds((current) =>
      current.includes(memberId)
        ? current.filter((id) => id !== memberId)
        : [...current, memberId]
    );
  };

  // Select all filtered members
  const toggleAllFiltered = () => {
    if (allFilteredSelected) {
      const filteredIds = new Set(
        filteredMembers.map((member) => member.id)
      );

      setSelectedMemberIds((current) =>
        current.filter((id) => !filteredIds.has(id))
      );
    } else {
      setSelectedMemberIds((current) => [
        ...new Set([
          ...current,
          ...filteredMembers.map((member) => member.id),
        ]),
      ]);
    }
  };

  // Submit bulk points transaction
  const handleSubmit = async (e) => {
    e.preventDefault();

    setStatusMessage({ type: "", text: "" });

    if (!currentUser) {
      setStatusMessage({
        type: "error",
        text: "Please sign in again before awarding points.",
      });
      return;
    }

    if (selectedMembers.length === 0) {
      setStatusMessage({
        type: "error",
        text: "Please select at least one member.",
      });
      return;
    }

    if (selectedMembers.length > MAX_MEMBERS_PER_BATCH) {
      setStatusMessage({
        type: "error",
        text: `You can award up to ${MAX_MEMBERS_PER_BATCH} members in one submission.`,
      });
      return;
    }

    if (!eventName.trim()) {
      setStatusMessage({
        type: "error",
        text: "Please enter the Event/Activity Name.",
      });
      return;
    }

    if (!reason.trim()) {
      setStatusMessage({
        type: "error",
        text: "Please enter a reason or remarks.",
      });
      return;
    }

    // Validate individual points
    const pointsByMember = {};

    for (const member of selectedMembers) {
      const value = pointsForMember(member.id);

      if (!Number.isInteger(value) || value <= 0) {
        setStatusMessage({
          type: "error",
          text: `Enter a valid whole number of points for ${
            member.name || "every selected member"
          }.`,
        });
        return;
      }

      pointsByMember[member.id] =
        actionType === "award" ? value : -value;
    }

    const confirmed = window.confirm(
      `${actionType === "award" ? "Award" : "Deduct"} points for ${
        selectedMembers.length
      } member(s)?\n\n` +
      `Event: ${eventName.trim()}\n` +
      `Category: ${category}\n` +
      `Total points: ${Math.abs(totalPoints)}\n\n` +
      `An individual activity and points-history record will be created for each member.`
    );

    if (!confirmed) return;

    setLoading(true);

    try {
      const batch = writeBatch(db);

      const adminName =
        userData?.name ||
        currentUser.displayName ||
        "Executive Board";

      selectedMembers.forEach((member) => {
        const memberPoints = pointsByMember[member.id];

        // 1. Update user points
        const userRef = doc(
          db,
          "users",
          member.id
        );

        batch.update(userRef, {
          totalPoints: increment(memberPoints),
          lastPointUpdateAt: serverTimestamp(),
        });

        // 2. Create activity record
        const activityRef = doc(
          collection(db, "activities")
        );

        batch.set(activityRef, {
          userId: member.id,
          userName: member.name || "Member",
          activityName: eventName.trim(),
          category: category,
          points: memberPoints,
          reason: reason.trim(),
          adminName: adminName,
          createdAt: serverTimestamp(),
        });

        // 3. Create points history record
        const pointHistoryRef = doc(
          collection(db, "points")
        );

        batch.set(pointHistoryRef, {
          userId: member.id,
          memberName: member.name || "Member",
          eventName: eventName.trim(),
          points: memberPoints,
          category: category,
          reason: reason.trim(),
          actionType: actionType,
          approvedBy: adminName,
          adminUid: currentUser.uid || "",
          timestamp: serverTimestamp(),
          status: "Approved",
        });
      });

      // Commit all transactions together
      await batch.commit();

      setStatusMessage({
        type: "success",
        text: `Successfully ${
          actionType === "award" ? "awarded" : "deducted"
        } points for ${selectedMembers.length} member(s). Total: ${Math.abs(
          totalPoints
        )} points.`,
      });

      setSelectedMemberIds([]);
      setEventName("");
      setReason("");
      setCustomPoints({});
      setSearch("");

    } catch (error) {
      console.error(
        "Error executing bulk points transaction:",
        error
      );

      setStatusMessage({
        type: "error",
        text:
          error.message ||
          "Failed to process bulk points transaction.",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#030014] text-white">

      {/* NAVBAR */}
      <nav className="border-b border-violet-900/40 bg-slate-950/80 backdrop-blur-md sticky top-0 z-50">
        <div className="max-w-5xl mx-auto px-6 h-20 flex items-center justify-between">

          <button
            onClick={() => navigate("/dashboard")}
            className="flex items-center gap-2 text-xs font-bold text-slate-400 hover:text-amber-400 transition cursor-pointer"
          >
            <ArrowLeft size={16} />
            Back to Dashboard
          </button>

          <div className="flex items-center gap-1.5 font-black text-lg">
            <span className="text-violet-400">Point</span>
            <span className="text-amber-400">Management</span>
          </div>

        </div>
      </nav>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8">

        {/* HEADER */}
        <div className="mb-6">

          <div className="flex items-center gap-2 text-amber-400 mb-2">
            <ShieldCheck size={18} />

            <span className="text-[10px] font-black uppercase tracking-[0.2em]">
              Admin Tools
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-black">
            Bulk Points Awarding
          </h1>

          <p className="text-sm text-slate-400 mt-1">
            Enter event details once, select participants,
            and process their points together.
          </p>

        </div>

        {/* STATUS MESSAGE */}
        {statusMessage.text && (
          <div
            className={`mb-6 p-4 rounded-2xl border flex items-center gap-3 text-xs font-bold ${
              statusMessage.type === "success"
                ? "bg-emerald-950/80 border-emerald-500 text-emerald-200"
                : "bg-rose-950/80 border-rose-500 text-rose-200"
            }`}
          >

            {statusMessage.type === "success" ? (
              <CheckCircle2 size={18} />
            ) : (
              <AlertCircle size={18} />
            )}

            <span>{statusMessage.text}</span>

          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="grid grid-cols-1 lg:grid-cols-5 gap-6"
        >
          {/* LEFT SECTION */}
          <section className="lg:col-span-3 bg-slate-900/90 border border-violet-900/40 rounded-3xl p-5 sm:p-7 shadow-2xl space-y-5">

            {/* EVENT NAME */}
            <div>

              <label className="block text-xs font-bold text-violet-300 uppercase tracking-wider mb-1">
                Event / Activity Name *
              </label>

              <input
                type="text"
                required
                placeholder="e.g. THISAI – The Career Compass"
                value={eventName}
                onChange={(e) => setEventName(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-violet-900/50 text-white text-sm outline-none focus:border-amber-400"
              />

            </div>

            {/* CATEGORY */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

              <div>

                <label className="block text-xs font-bold text-violet-300 uppercase tracking-wider mb-1">
                  Category
                </label>

                <select
                  value={category}
                  onChange={(e) =>
                    handleCategoryChange(e.target.value)
                  }
                  className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-violet-900/50 text-white text-sm outline-none focus:border-amber-400"
                >

                  {DEFAULT_CATEGORIES.map((item) => (
                    <option
                      key={item.name}
                      value={item.name}
                    >
                      {item.name}{" "}
                      {item.points > 0
                        ? `(${item.points} pts)`
                        : ""}
                    </option>
                  ))}

                </select>

              </div>

              {/* ACTION TYPE */}
              <div>

                <label className="block text-xs font-bold text-violet-300 uppercase tracking-wider mb-1">
                  Action Type
                </label>

                <div className="grid grid-cols-2 gap-2">

                  <button
                    type="button"
                    onClick={() => setActionType("award")}
                    className={`py-3 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 border transition ${
                      actionType === "award"
                        ? "bg-emerald-500 border-emerald-400 text-slate-950"
                        : "bg-slate-950 border-slate-800 text-slate-400"
                    }`}
                  >
                    <PlusCircle size={15} />
                    Award
                  </button>

                  <button
                    type="button"
                    onClick={() => setActionType("deduct")}
                    className={`py-3 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 border transition ${
                      actionType === "deduct"
                        ? "bg-rose-600 border-rose-400 text-white"
                        : "bg-slate-950 border-slate-800 text-slate-400"
                    }`}
                  >
                    <MinusCircle size={15} />
                    Deduct
                  </button>

                </div>

              </div>

            </div>

            {/* POINTS MODE */}
            <div>

              <label className="block text-xs font-bold text-violet-300 uppercase tracking-wider mb-2">
                Points Assignment
              </label>

              <div className="grid grid-cols-2 gap-2 mb-3">

                <button
                  type="button"
                  onClick={() => setPointsMode("same")}
                  className={`py-3 rounded-xl border text-xs font-black ${
                    pointsMode === "same"
                      ? "border-amber-400 bg-amber-400/10 text-amber-300"
                      : "border-slate-800 bg-slate-950 text-slate-400"
                  }`}
                >
                  Same Points
                </button>

                <button
                  type="button"
                  onClick={() => setPointsMode("custom")}
                  className={`py-3 rounded-xl border text-xs font-black ${
                    pointsMode === "custom"
                      ? "border-amber-400 bg-amber-400/10 text-amber-300"
                      : "border-slate-800 bg-slate-950 text-slate-400"
                  }`}
                >
                  Custom Per Member
                </button>

              </div>

              {pointsMode === "same" ? (

                <div>

                  <label className="block text-[11px] font-bold text-slate-400 mb-1">
                    Points Per Member *
                  </label>

                  <input
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={pointsAmount}
                    onChange={(e) =>
                      setPointsAmount(e.target.value)
                    }
                    className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-violet-900/50 text-white text-sm font-black outline-none focus:border-amber-400"
                  />

                </div>

              ) : (

                <p className="text-xs text-slate-400 bg-slate-950 rounded-xl p-3 border border-violet-900/30">
                  Enter separate points for each selected member
                  in the participant list.
                </p>

              )}

            </div>

            {/* REASON */}
            <div>

              <label className="block text-xs font-bold text-violet-300 uppercase tracking-wider mb-1">
                Reason / Remarks *
              </label>

              <textarea
                rows={3}
                required
                placeholder="e.g. Participated in and contributed to the event."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-violet-900/50 text-white text-sm outline-none focus:border-amber-400 resize-y"
              />

            </div>

            {/* SUMMARY */}
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">

              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">
                  Selected Participants
                </span>

                <strong className="text-white">
                  {selectedMembers.length}
                </strong>
              </div>

              <div className="flex items-center justify-between text-xs mt-2">

                <span className="text-slate-400">
                  Total Points
                </span>

                <strong className="text-amber-300 text-lg">
                  {Math.abs(totalPoints).toLocaleString("en-IN")} pts
                </strong>

              </div>

              <p className="text-[10px] text-slate-500 mt-2">
                Each member receives an individual activity
                and points-history entry.
              </p>

            </div>

            {/* SUBMIT */}
            <button
              type="submit"
              disabled={
                loading ||
                members.length === 0 ||
                selectedMembers.length === 0
              }
              className={`w-full py-4 rounded-2xl font-black text-sm shadow-xl transition flex items-center justify-center gap-2 disabled:opacity-50 ${
                actionType === "award"
                  ? "bg-gradient-to-r from-emerald-500 to-teal-400 text-slate-950"
                  : "bg-gradient-to-r from-rose-600 to-rose-500 text-white"
              }`}
            >

              {loading ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <>
                  <History size={17} />

                  {actionType === "award"
                    ? "Confirm & Award Points"
                    : "Confirm & Deduct Points"}
                </>
              )}

            </button>

          </section>

          {/* RIGHT SECTION: MEMBERS */}
          <section className="lg:col-span-2 bg-slate-900/90 border border-violet-900/40 rounded-3xl p-5 sm:p-6 shadow-2xl">

            <div className="flex items-center justify-between mb-4">

              <div>
                <h2 className="font-black text-lg">
                  Participants
                </h2>

                <p className="text-[11px] text-slate-500">
                  Choose one or more members
                </p>
              </div>

              <div className="flex items-center gap-1.5 text-amber-300 text-xs font-bold">
                <Users size={16} />
                {selectedMembers.length} selected
              </div>

            </div>

            {/* SEARCH */}
            <div className="relative mb-3">

              <Search
                size={15}
                className="absolute left-3.5 top-3.5 text-slate-500"
              />

              <input
                type="text"
                placeholder="Search name, email or role..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-10 pr-3 py-3 bg-slate-950 border border-violet-900/50 rounded-xl text-white text-xs outline-none focus:border-amber-400"
              />

            </div>

            {/* SELECT ALL */}
            <button
              type="button"
              onClick={toggleAllFiltered}
              disabled={filteredMembers.length === 0}
              className="w-full mb-3 flex items-center justify-center gap-2 py-2.5 rounded-xl border border-amber-500/30 bg-amber-500/5 text-amber-300 text-xs font-bold disabled:opacity-40"
            >

              {allFilteredSelected ? (
                <CheckSquare size={15} />
              ) : (
                <Square size={15} />
              )}

              {allFilteredSelected
                ? "Deselect Filtered Members"
                : "Select All Filtered Members"}

            </button>

            {/* MEMBER LIST */}
            <div className="max-h-[520px] overflow-y-auto space-y-2 pr-1">

              {filteredMembers.map((member) => {

                const checked =
                  selectedMemberIds.includes(member.id);

                return (

                  <div
                    key={member.id}
                    className={`rounded-xl border p-3 transition ${
                      checked
                        ? "border-amber-500/50 bg-amber-500/10"
                        : "border-slate-800 bg-slate-950/70"
                    }`}
                  >

                    <label className="flex items-start gap-3 cursor-pointer">

                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          toggleMember(member.id)
                        }
                        className="mt-1 h-4 w-4 accent-amber-400"
                      />

                      <span className="min-w-0 flex-1">

                        <span className="block text-xs font-bold text-white truncate">
                          {member.name || "Member"}
                        </span>

                        <span className="block text-[10px] text-slate-500 truncate">
                          {member.role || "Member"} ·{" "}
                          {Number(member.totalPoints) || 0} current pts
                        </span>

                      </span>

                    </label>

                    {/* CUSTOM POINTS */}
                    {checked && pointsMode === "custom" && (

                      <div className="mt-3 pl-7">

                        <label className="block text-[10px] font-bold text-amber-300 uppercase mb-1">
                          Points for {member.name || "Member"}
                        </label>

                        <input
                          type="number"
                          min="1"
                          step="1"
                          required
                          value={customPoints[member.id] ?? ""}
                          onChange={(e) =>
                            setCustomPoints((current) => ({
                              ...current,
                              [member.id]: e.target.value,
                            }))
                          }
                          placeholder="Enter points"
                          className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-violet-900/50 text-white text-xs outline-none focus:border-amber-400"
                        />

                      </div>

                    )}

                  </div>

                );

              })}

              {filteredMembers.length === 0 && (

                <p className="text-center text-xs text-slate-500 py-8">
                  No members match your search.
                </p>

              )}

            </div>

          </section>

        </form>

      </main>

    </div>
  );
}
