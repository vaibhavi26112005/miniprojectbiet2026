import React, { useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  Calendar,
  CheckCircle2,
  FileText,
  Info,
  MapPin,
  MessageSquare,
  Search,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import type { Connection, Job, JobApplication, JobSeekerProfile, Message, UserProfile } from '../../types/index.ts';
import { saveJobSeekerProfile, sendDirectMessage, submitJobApplication } from '../../services/firestoreService.ts';
import { formatINR } from '../../lib/currency.ts';

function formatTimestampDate(val: unknown): string {
  if (!val) return 'Just now';
  try {
    if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
      return (val as { toDate: () => Date }).toDate().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    }
    if (typeof val === 'object' && val !== null && 'seconds' in val && typeof (val as { seconds: number }).seconds === 'number') {
      return new Date((val as { seconds: number }).seconds * 1000).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    }
    const d = new Date(String(val));
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    }
  } catch {
    // ignore
  }
  return 'Recent';
}

interface JobSeekerDashboardProps {
  user: UserProfile;
  jobs: Job[];
  applications: JobApplication[];
  seekerProfile: JobSeekerProfile | null;
  connections: Connection[];
  messages: Message[];
  requestedTab?: { tab: string; nonce: number } | null;
  onRefresh: () => Promise<void>;
}

function parseJobLocation(job: Job): { city: string; state: string } {
  if (job.city || job.state) {
    return {
      city: (job.city || '').trim(),
      state: (job.state || '').trim(),
    };
  }
  const parts = (job.location || '').split(',').map((p) => p.trim());
  return {
    city: parts[0] || '',
    state: parts[1] || '',
  };
}

function isJobExpired(job: Job): boolean {
  if (!job.deadline) return false;
  const d = new Date(job.deadline);
  if (Number.isNaN(d.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return d < today;
}

function extractYears(text: string): number {
  const m = text.match(/(\d+(\.\d+)?)/);
  return m ? Number(m[1]) : 0;
}

export function JobSeekerDashboard({
  user,
  jobs,
  applications,
  seekerProfile,
  connections,
  messages,
  requestedTab,
  onRefresh,
}: JobSeekerDashboardProps) {
  const [subTab, setSubTab] = useState<'recommended' | 'search' | 'applications' | 'messages' | 'profile'>('recommended');
  const [searchTitle, setSearchTitle] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [skillFilter, setSkillFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('All');

  const [selectedJob, setSelectedJob] = useState<Job | null>(null);
  const [applicantPhone, setApplicantPhone] = useState(user.mobile || '');
  const [coverNote, setCoverNote] = useState('');
  const [resumeFileName, setResumeFileName] = useState(seekerProfile?.resumeFileName ?? '');
  const [submittingApp, setSubmittingApp] = useState(false);
  const [activeConnId, setActiveConnId] = useState(connections[0]?.id ?? '');
  const [chatInput, setChatInput] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    if (!requestedTab) return;
    const valid = ['recommended', 'search', 'applications', 'messages', 'profile'] as const;
    if ((valid as readonly string[]).includes(requestedTab.tab)) {
      setSubTab(requestedTab.tab as typeof subTab);
    } else if (requestedTab.tab === 'network') {
      setSubTab('messages');
    }
  }, [requestedTab]);

  useEffect(() => {
    if (!activeConnId && connections.length > 0) {
      setActiveConnId(connections[0].id);
    }
  }, [activeConnId, connections]);

  const [profileForm, setProfileForm] = useState({
    fullName: seekerProfile?.fullName ?? user.fullName,
    photoUrl: seekerProfile?.photoUrl ?? '',
    currentCity: seekerProfile?.currentCity ?? (user.location?.split(',')[0]?.trim() || ''),
    preferredCity: seekerProfile?.preferredCity ?? (seekerProfile?.preferredLocation?.split(',')[0]?.trim() || user.location?.split(',')[0]?.trim() || ''),
    state: seekerProfile?.state ?? (user.location?.split(',')[1]?.trim() || ''),
    skills: seekerProfile?.skills?.join(', ') ?? '',
    nonTechnicalSkills: seekerProfile?.nonTechnicalSkills?.join(', ') ?? '',
    qualifications: seekerProfile?.qualifications ?? '',
    experience: seekerProfile?.experience ?? '',
    preferredJobCategory: seekerProfile?.preferredJobCategory ?? '',
    preferredEmploymentType: seekerProfile?.preferredEmploymentType ?? 'Full-time',
    expectedSalaryINR: seekerProfile?.expectedSalaryINR ? String(seekerProfile.expectedSalaryINR) : '',
    certifications: seekerProfile?.certifications ?? '',
    resumeSummary: seekerProfile?.resumeSummary ?? '',
    resumeFileName: seekerProfile?.resumeFileName ?? '',
  });

  const activeJobs = useMemo(() => jobs.filter((j) => j.isActive && !j.isDeleted && !isJobExpired(j)), [jobs]);

  const combinedSeekerSkills = useMemo(() => {
    const raw = [
      ...profileForm.skills.split(','),
      ...profileForm.nonTechnicalSkills.split(','),
    ];
    return Array.from(new Set(raw.map((s) => s.trim().toLowerCase()).filter(Boolean)));
  }, [profileForm.skills, profileForm.nonTechnicalSkills]);

  const filteredJobs = useMemo(() => {
    const tq = searchTitle.trim().toLowerCase();
    const lq = locationFilter.trim().toLowerCase();
    const stq = stateFilter.trim().toLowerCase();
    const sq = skillFilter.trim().toLowerCase();

    return activeJobs.filter((j) => {
      const parsed = parseJobLocation(j);
      const mTitle =
        !tq ||
        j.title.toLowerCase().includes(tq) ||
        j.businessName.toLowerCase().includes(tq) ||
        (j.category || '').toLowerCase().includes(tq);
      const mLoc =
        !lq ||
        j.location.toLowerCase().includes(lq) ||
        parsed.city.toLowerCase().includes(lq);
      const mState = !stq || parsed.state.toLowerCase().includes(stq) || j.location.toLowerCase().includes(stq);
      const mSkill = !sq || j.skills.some((s) => s.toLowerCase().includes(sq));
      const mType = typeFilter === 'All' || j.employmentType === typeFilter;
      return mTitle && mLoc && mState && mSkill && mType;
    });
  }, [activeJobs, searchTitle, locationFilter, stateFilter, skillFilter, typeFilter]);

  const recommendations = useMemo(() => {
    const prefCity = profileForm.preferredCity.trim().toLowerCase();
    const currCity = profileForm.currentCity.trim().toLowerCase();
    const prefState = profileForm.state.trim().toLowerCase();
    const qualText = profileForm.qualifications.trim().toLowerCase();
    const seekerExpYears = extractYears(profileForm.experience);
    const prefCat = profileForm.preferredJobCategory.trim().toLowerCase();

    return activeJobs
      .map((job) => {
        const parsed = parseJobLocation(job);
        const jobCity = parsed.city.toLowerCase();
        const jobState = parsed.state.toLowerCase();
        const reqSkills = job.skills.map((s) => s.trim()).filter(Boolean);

        // 1. Skill compatibility (up to 45 pts)
        const matchedSkills = reqSkills.filter((rs) =>
          combinedSeekerSkills.some((ss) => rs.toLowerCase().includes(ss) || ss.includes(rs.toLowerCase())),
        );
        const missingSkills = reqSkills.filter((rs) => !matchedSkills.includes(rs));
        const skillPct = reqSkills.length > 0 ? Math.round((matchedSkills.length / reqSkills.length) * 100) : 50;
        const skillPoints = (skillPct / 100) * 45;

        // 2. City & state compatibility (up to 25 pts)
        let cityPoints = 0;
        let cityMatchLabel = 'Different city';
        if (prefCity && jobCity && (jobCity.includes(prefCity) || prefCity.includes(jobCity))) {
          cityPoints = 25;
          cityMatchLabel = 'Matches Preferred City';
        } else if (currCity && jobCity && (jobCity.includes(currCity) || currCity.includes(jobCity))) {
          cityPoints = 20;
          cityMatchLabel = 'Matches Current City';
        } else if (prefState && jobState && (jobState.includes(prefState) || prefState.includes(jobState))) {
          cityPoints = 12;
          cityMatchLabel = 'Same State';
        } else if (!prefCity && !currCity) {
          cityPoints = 10;
          cityMatchLabel = 'City preference not set';
        }

        // 3. Qualification compatibility (up to 10 pts)
        const jobQual = (job.qualifications || '').toLowerCase();
        const qualMatch =
          !jobQual ||
          (qualText &&
            jobQual
              .split(/[\s,/]+/)
              .filter((w) => w.length >= 2)
              .some((w) => qualText.includes(w)));
        const qualPoints = qualMatch ? 10 : 3;

        // 4. Experience compatibility (up to 10 pts)
        const jobExpYears = extractYears(job.experience || '');
        const expMatch = jobExpYears === 0 || seekerExpYears >= jobExpYears;
        const expPoints = expMatch ? 10 : seekerExpYears > 0 ? 5 : 2;

        // 5. Employment type & category preference (up to 10 pts)
        const typeMatch = !profileForm.preferredEmploymentType || job.employmentType === profileForm.preferredEmploymentType;
        const catMatch = !prefCat || (job.category || '').toLowerCase().includes(prefCat) || job.title.toLowerCase().includes(prefCat);
        const prefPoints = (typeMatch ? 6 : 0) + (catMatch ? 4 : 0);

        const score = Math.min(100, Math.round(skillPoints + cityPoints + qualPoints + expPoints + prefPoints));

        return {
          job,
          parsedLocation: parsed,
          matchedSkills,
          missingSkills,
          skillPct,
          cityMatchLabel,
          isCityStrong: cityPoints >= 20,
          qualMatch: Boolean(qualMatch),
          expMatch,
          typeMatch,
          score,
        };
      })
      .sort((a, b) => b.score - a.score);
  }, [
    activeJobs,
    combinedSeekerSkills,
    profileForm.preferredCity,
    profileForm.currentCity,
    profileForm.state,
    profileForm.qualifications,
    profileForm.experience,
    profileForm.preferredEmploymentType,
    profileForm.preferredJobCategory,
  ]);

  const handleSaveSeekerProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setFeedback(null);
    try {
      const salaryVal = profileForm.expectedSalaryINR.trim() ? Number(profileForm.expectedSalaryINR) : undefined;
      await saveJobSeekerProfile({
        uid: user.uid,
        fullName: profileForm.fullName.trim() || user.fullName,
        photoUrl: profileForm.photoUrl.trim(),
        currentCity: profileForm.currentCity.trim(),
        preferredCity: profileForm.preferredCity.trim(),
        state: profileForm.state.trim(),
        preferredLocation: [profileForm.preferredCity.trim() || profileForm.currentCity.trim(), profileForm.state.trim()]
          .filter(Boolean)
          .join(', '),
        qualifications: profileForm.qualifications.trim(),
        skills: profileForm.skills
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 25),
        nonTechnicalSkills: profileForm.nonTechnicalSkills
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 25),
        experience: profileForm.experience.trim(),
        certifications: profileForm.certifications.trim(),
        resumeSummary: profileForm.resumeSummary.trim(),
        resumeFileName: profileForm.resumeFileName.trim(),
        preferredJobCategory: profileForm.preferredJobCategory.trim(),
        preferredEmploymentType: profileForm.preferredEmploymentType,
        expectedSalaryINR: salaryVal !== undefined && !Number.isNaN(salaryVal) && salaryVal >= 0 ? salaryVal : undefined,
      });
      setFeedback({ type: 'ok', text: 'Profile saved! Recommended Jobs For You has been re-ranked by city & skills.' });
      await onRefresh();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save career profile.' });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJob) return;
    if (applications.some((a) => a.jobId === selectedJob.id)) {
      setFeedback({ type: 'err', text: 'You have already applied to this vacancy.' });
      return;
    }
    setSubmittingApp(true);
    try {
      await submitJobApplication({
        jobId: selectedJob.id,
        jobTitle: selectedJob.title,
        businessId: selectedJob.businessId,
        businessName: selectedJob.businessName,
        businessOwnerId: selectedJob.ownerId,
        applicantId: user.uid,
        applicantName: profileForm.fullName || user.fullName,
        applicantEmail: user.email,
        applicantPhone: applicantPhone.trim() || user.mobile || '',
        skills: [
          ...profileForm.skills.split(',').map((s) => s.trim()).filter(Boolean),
          ...profileForm.nonTechnicalSkills.split(',').map((s) => s.trim()).filter(Boolean),
        ].slice(0, 25),
        experience: profileForm.experience,
        qualifications: profileForm.qualifications,
        resumeText: profileForm.resumeSummary,
        resumeFileName: resumeFileName || profileForm.resumeFileName || 'resume.pdf',
        coverNote: coverNote.trim(),
      });
      const appliedTitle = selectedJob.title;
      setCoverNote('');
      setSelectedJob(null);
      setSubTab('applications');
      setFeedback({
        type: 'ok',
        text: `Application submitted for ${appliedTitle}! Sent directly to ${selectedJob.businessName}. Track updates in Application History.`,
      });
      await onRefresh();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to submit application.' });
    } finally {
      setSubmittingApp(false);
    }
  };

  const handleSendSeekerMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const conn = connections.find((c) => c.id === activeConnId);
    if (!conn || !chatInput.trim()) return;
    const receiverId = conn.userA === user.uid ? conn.userB : conn.userA;
    try {
      await sendDirectMessage({
        connectionId: conn.id,
        senderId: user.uid,
        senderName: user.fullName,
        receiverId,
        text: chatInput.trim(),
      });
      setChatInput('');
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not send message.' });
    }
  };

  const activeMessages = useMemo(
    () => messages.filter((m) => m.connectionId === activeConnId),
    [messages, activeConnId],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex flex-wrap p-1 bg-slate-200/70 rounded-xl gap-1">
          {[
            { id: 'recommended', label: `Recommended Jobs For You (${recommendations.length})` },
            { id: 'search', label: `Browse All Jobs (${filteredJobs.length})` },
            { id: 'applications', label: `Application History (${applications.length})` },
            { id: 'messages', label: `Messages (${connections.length})` },
            { id: 'profile', label: 'Career Profile & Skills' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === t.id ? 'bg-white text-[#0F172A]' : 'text-slate-600 hover:text-[#0F172A]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {(profileForm.preferredCity || profileForm.currentCity) && (
          <div className="inline-flex items-center gap-1.5 text-xs text-slate-600 bg-white border border-slate-200 rounded-lg px-3 py-1.5">
            <MapPin className="w-3.5 h-3.5 text-[#4F46E5]" />
            <span>
              Matching city: <strong>{profileForm.preferredCity || profileForm.currentCity}</strong>
              {profileForm.state ? `, ${profileForm.state}` : ''}
            </span>
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* RECOMMENDED JOBS FOR YOU */}
      {subTab === 'recommended' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-indigo-50/80 border border-indigo-200 text-xs text-[#1E1B4B] flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 shrink-0 mt-0.5 text-[#4F46E5]" />
            <div className="space-y-0.5">
              <p>
                <strong>Recommended Jobs For You</strong> ranks active openings using your saved Technical &amp; Non-Technical Skills (45%), City/State match (25%), Qualification (10%), Experience (10%), and Employment/Category preferences (10%).
              </p>
              {combinedSeekerSkills.length === 0 && (
                <button
                  type="button"
                  onClick={() => setSubTab('profile')}
                  className="text-[#4F46E5] font-semibold underline cursor-pointer"
                >
                  Complete your Career Profile &amp; Skills to personalize recommendations →
                </button>
              )}
            </div>
          </div>

          {recommendations.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <Briefcase className="w-8 h-8 text-slate-300 mx-auto mb-3" />
              <p className="text-sm font-semibold text-[#0F172A]">No active job openings posted yet.</p>
              <p className="text-xs text-slate-500 mt-1">New roles published by registered businesses appear here automatically.</p>
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-5">
              {recommendations.map(
                ({
                  job,
                  parsedLocation,
                  matchedSkills,
                  missingSkills,
                  skillPct,
                  cityMatchLabel,
                  isCityStrong,
                  qualMatch,
                  expMatch,
                  typeMatch,
                  score,
                }) => {
                  const applied = applications.some((a) => a.jobId === job.id);
                  return (
                    <div key={job.id} className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-xs text-slate-500">
                              {job.businessName} · {job.employmentType} ·{' '}
                              {parsedLocation.city ? `${parsedLocation.city}${parsedLocation.state ? `, ${parsedLocation.state}` : ''}` : job.location}
                            </p>
                            <h3 className="font-display font-bold text-lg text-[#0F172A] mt-0.5">{job.title}</h3>
                            {job.salaryRange && (
                              <p className="font-mono text-xs font-semibold text-[#4F46E5] mt-0.5">{job.salaryRange}</p>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <span className="inline-block font-mono text-sm font-bold text-[#5B21B6] bg-purple-50 border border-purple-200 rounded-lg px-2.5 py-1 tabular-nums">
                              {score}% Fit
                            </span>
                            <p className="text-[10px] text-slate-500 mt-0.5 tabular-nums">Skills {skillPct}%</p>
                          </div>
                        </div>

                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs space-y-1.5">
                          <p className={isCityStrong ? 'text-emerald-700 font-medium' : 'text-slate-600'}>
                            <strong>City Match:</strong> {cityMatchLabel}
                          </p>
                          <p className="text-emerald-800">
                            <strong>Matching Skills:</strong>{' '}
                            {matchedSkills.length > 0 ? matchedSkills.join(', ') : 'None matched yet'}
                          </p>
                          <p className="text-amber-800">
                            <strong>Missing Skills:</strong>{' '}
                            {missingSkills.length > 0 ? missingSkills.join(', ') : 'All listed skills covered'}
                          </p>
                          <p className="text-slate-600">
                            <strong>Criteria:</strong>{' '}
                            {qualMatch ? 'Qualification aligned' : 'Check qualification'} ·{' '}
                            {expMatch ? 'Experience aligned' : 'Higher experience requested'} ·{' '}
                            {typeMatch ? 'Preferred type' : job.employmentType}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                        <span className="text-xs text-slate-500">{job.deadline ? `Apply by ${job.deadline}` : 'Open vacancy'}</span>
                        {applied ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Applied
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setSelectedJob(job)}
                            className="px-4 py-2 bg-[#0F172A] text-white text-xs font-semibold rounded-lg hover:bg-[#1E1B4B] cursor-pointer"
                          >
                            View &amp; Apply
                          </button>
                        )}
                      </div>
                    </div>
                  );
                },
              )}
            </div>
          )}
        </div>
      )}

      {/* BROWSE ALL JOBS WITH CITY & STATE FILTERS */}
      {subTab === 'search' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchTitle}
                  onChange={(e) => setSearchTitle(e.target.value)}
                  placeholder="Title, business, category"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <input
                type="text"
                value={locationFilter}
                onChange={(e) => setLocationFilter(e.target.value)}
                placeholder="City / Location"
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={stateFilter}
                onChange={(e) => setStateFilter(e.target.value)}
                placeholder="State (e.g. KA, MH)"
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={skillFilter}
                onChange={(e) => setSkillFilter(e.target.value)}
                placeholder="Skill (e.g. Sales, Excel)"
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="All">All Types</option>
                <option value="Full-time">Full-time</option>
                <option value="Part-time">Part-time</option>
                <option value="Contract">Contract</option>
                <option value="Internship">Internship</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {profileForm.currentCity && (
                <button
                  type="button"
                  onClick={() => setLocationFilter(profileForm.currentCity)}
                  className="px-2.5 py-1 rounded-md border border-slate-300 hover:bg-slate-50 cursor-pointer"
                >
                  Filter: Current City ({profileForm.currentCity})
                </button>
              )}
              {profileForm.preferredCity && (
                <button
                  type="button"
                  onClick={() => setLocationFilter(profileForm.preferredCity)}
                  className="px-2.5 py-1 rounded-md border border-indigo-200 bg-indigo-50 text-[#4F46E5] font-medium hover:bg-indigo-100 cursor-pointer"
                >
                  Filter: Preferred City ({profileForm.preferredCity})
                </button>
              )}
              {(locationFilter || stateFilter || skillFilter || searchTitle || typeFilter !== 'All') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTitle('');
                    setLocationFilter('');
                    setStateFilter('');
                    setSkillFilter('');
                    setTypeFilter('All');
                  }}
                  className="text-slate-500 hover:text-[#0F172A] underline cursor-pointer ml-1"
                >
                  Clear filters
                </button>
              )}
            </div>
          </div>

          {filteredJobs.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              No active job vacancies match your current city, state, or skill filters.
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-5">
              {filteredJobs.map((job) => {
                const parsed = parseJobLocation(job);
                const applied = applications.some((a) => a.jobId === job.id);
                return (
                  <div key={job.id} className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between">
                    <div>
                      <p className="text-xs text-slate-500">
                        {job.businessName} · {job.employmentType} ·{' '}
                        {parsed.city ? `${parsed.city}${parsed.state ? `, ${parsed.state}` : ''}` : job.location}
                      </p>
                      <h3 className="font-display font-bold text-lg text-[#0F172A] mt-1">{job.title}</h3>
                      {job.salaryRange && <p className="font-mono text-xs font-semibold text-[#4F46E5] mt-1">{job.salaryRange}</p>}
                      <p className="text-sm text-slate-600 mt-2 line-clamp-3">{job.description}</p>
                      <p className="text-xs text-slate-500 mt-3">Required skills: {job.skills.join(' · ')}</p>
                    </div>
                    <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between">
                      <span className="text-xs text-slate-500">{job.deadline ? `Apply by ${job.deadline}` : 'Open vacancy'}</span>
                      {applied ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Applied
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSelectedJob(job)}
                          className="px-4 py-2 bg-[#0F172A] text-white text-xs font-semibold rounded-lg hover:bg-[#1E1B4B] cursor-pointer"
                        >
                          View &amp; Apply
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* APPLICATION HISTORY */}
      {subTab === 'applications' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-base text-[#0F172A]">Application History</h3>
                <p className="text-xs text-slate-500">Live updates from Business Owners appear here automatically.</p>
              </div>
              <span className="text-xs font-mono font-semibold text-slate-600">{applications.length} total</span>
            </div>
            {applications.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">You haven&apos;t submitted any job applications yet.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {applications.map((app) => {
                  const matchedConn = connections.find((c) => c.participantIds.includes(app.businessOwnerId));
                  const statusTone =
                    app.status === 'Selected' || app.status === 'Accepted'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : app.status === 'Rejected'
                        ? 'bg-rose-50 border-rose-200 text-rose-700'
                        : app.status === 'Interview Scheduled'
                          ? 'bg-indigo-50 border-indigo-200 text-[#4F46E5]'
                          : app.status === 'Shortlisted'
                            ? 'bg-purple-50 border-purple-200 text-[#5B21B6]'
                            : 'bg-amber-50 border-amber-200 text-amber-700';

                  const matchedJob = jobs.find((j) => j.id === app.jobId);
                  return (
                    <div key={app.id} className="p-5 space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h4 className="font-display font-bold text-base text-[#0F172A]">{app.jobTitle}</h4>
                          <p className="text-xs text-slate-500">
                            {app.businessName || matchedJob?.businessName || 'Business'} · Submitted {formatTimestampDate(app.createdAt)} · Resume: {app.resumeFileName || 'Profile Resume'}
                          </p>
                        </div>
                        <span className={`px-2.5 py-1 text-xs font-semibold rounded-lg border ${statusTone}`}>
                          {app.status}
                        </span>
                      </div>

                      {/* Progression Steps */}
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                        {(['Submitted', 'Under Review', 'Shortlisted', 'Interview Scheduled', 'Selected'] as const).map((step, idx) => {
                          const order = ['Submitted', 'Under Review', 'Shortlisted', 'Interview Scheduled', 'Selected', 'Accepted'];
                          const curIdx = app.status === 'Rejected' ? -1 : order.indexOf(app.status);
                          const reached = curIdx >= idx;
                          return (
                            <React.Fragment key={step}>
                              <span className={reached ? 'text-[#4F46E5] font-semibold' : ''}>{step}</span>
                              {idx < 4 && <span>→</span>}
                            </React.Fragment>
                          );
                        })}
                        {app.status === 'Rejected' && <span className="text-rose-600 font-semibold ml-1">(Rejected)</span>}
                      </div>

                      {(app.interviewDate || app.interviewNote) && (
                        <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200 text-xs text-[#1E1B4B] flex items-start gap-2">
                          <Calendar className="w-4 h-4 text-[#4F46E5] shrink-0 mt-0.5" />
                          <div>
                            <p className="font-semibold">Interview Update{app.interviewDate ? `: ${app.interviewDate}` : ''}</p>
                            {app.interviewNote && <p className="mt-0.5">{app.interviewNote}</p>}
                          </div>
                        </div>
                      )}

                      {app.ownerResponse && (
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                          <span className="font-semibold text-[#0F172A]">Business Owner Response: </span>
                          {app.ownerResponse}
                        </div>
                      )}

                      {matchedConn && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveConnId(matchedConn.id);
                            setSubTab('messages');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#4F46E5] bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Open Messages
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* DIRECT MESSAGES WITH EMPLOYERS */}
      {subTab === 'messages' && (
        <div className="bg-white border border-slate-200 rounded-2xl flex flex-col min-h-[440px]">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#4F46E5]" />
              <h3 className="font-display font-bold text-sm text-[#0F172A]">Employer Messages</h3>
            </div>
            {connections.length > 0 && (
              <select
                value={activeConnId || connections[0].id}
                onChange={(e) => setActiveConnId(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.userA === user.uid ? c.userBName : c.userAName}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[340px]">
            {connections.length === 0 ? (
              <p className="py-12 text-center text-sm text-slate-500">
                Messages from business owners who invite you for an interview or respond to your application will appear here.
              </p>
            ) : activeMessages.length === 0 ? (
              <p className="py-12 text-center text-sm text-slate-500">No messages yet. Say hello!</p>
            ) : (
              activeMessages.map((m) => (
                <div
                  key={m.id}
                  className={`max-w-[80%] p-3 rounded-xl text-sm ${
                    m.senderId === user.uid ? 'ml-auto bg-[#0F172A] text-white' : 'bg-slate-100 text-[#0F172A]'
                  }`}
                >
                  <p className="text-[11px] opacity-75 mb-0.5">{m.senderName}</p>
                  <p>{m.text}</p>
                </div>
              ))
            )}
          </div>
          {connections.length > 0 && (
            <form onSubmit={handleSendSeekerMessage} className="p-3 border-t border-slate-200 flex gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Write a reply..."
                className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                className="px-4 py-2 bg-[#4F46E5] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </form>
          )}
        </div>
      )}

      {/* EXTENDED CAREER PROFILE */}
      {subTab === 'profile' && (
        <form onSubmit={handleSaveSeekerProfile} className="bg-white border border-slate-200 rounded-2xl p-6 max-w-3xl space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="font-display font-bold text-lg text-[#0F172A]">Career Profile &amp; Skills</h3>
              <p className="text-xs text-slate-500 mt-0.5">All fields below power your city-based and skill-based job recommendations.</p>
            </div>
            {profileForm.expectedSalaryINR && Number(profileForm.expectedSalaryINR) > 0 && (
              <span className="font-mono text-xs font-semibold text-[#4F46E5] bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1">
                Target: {formatINR(Number(profileForm.expectedSalaryINR))}/mo
              </span>
            )}
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={profileForm.fullName}
                onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Preferred Job Category</label>
              <input
                type="text"
                value={profileForm.preferredJobCategory}
                onChange={(e) => setProfileForm({ ...profileForm, preferredJobCategory: e.target.value })}
                placeholder="e.g. Sales, Retail, Bakery, Software"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Current City</label>
              <input
                type="text"
                value={profileForm.currentCity}
                onChange={(e) => setProfileForm({ ...profileForm, currentCity: e.target.value })}
                placeholder="e.g. Bengaluru"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Preferred Job City</label>
              <input
                type="text"
                value={profileForm.preferredCity}
                onChange={(e) => setProfileForm({ ...profileForm, preferredCity: e.target.value })}
                placeholder="e.g. Mysuru"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
              <input
                type="text"
                value={profileForm.state}
                onChange={(e) => setProfileForm({ ...profileForm, state: e.target.value })}
                placeholder="e.g. Karnataka"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Technical Skills (comma separated)</label>
              <input
                type="text"
                value={profileForm.skills}
                onChange={(e) => setProfileForm({ ...profileForm, skills: e.target.value })}
                placeholder="e.g. Inventory Control, Excel, POS Billing"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Non-Technical Skills (comma separated)</label>
              <input
                type="text"
                value={profileForm.nonTechnicalSkills}
                onChange={(e) => setProfileForm({ ...profileForm, nonTechnicalSkills: e.target.value })}
                placeholder="e.g. Communication, Customer Service, Teamwork"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Educational Qualification</label>
              <input
                type="text"
                value={profileForm.qualifications}
                onChange={(e) => setProfileForm({ ...profileForm, qualifications: e.target.value })}
                placeholder="e.g. B.Com, BBA, Diploma, 12th Pass"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Experience</label>
              <input
                type="text"
                value={profileForm.experience}
                onChange={(e) => setProfileForm({ ...profileForm, experience: e.target.value })}
                placeholder="e.g. 2 years in retail sales"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Employment Type</label>
              <select
                value={profileForm.preferredEmploymentType}
                onChange={(e) => setProfileForm({ ...profileForm, preferredEmploymentType: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="Full-time">Full-time</option>
                <option value="Part-time">Part-time</option>
                <option value="Contract">Contract</option>
                <option value="Internship">Internship</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Expected Salary (₹ INR)</label>
              <input
                type="number"
                min="0"
                value={profileForm.expectedSalaryINR}
                onChange={(e) => setProfileForm({ ...profileForm, expectedSalaryINR: e.target.value })}
                placeholder="e.g. 25000"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Certifications</label>
              <input
                type="text"
                value={profileForm.certifications}
                onChange={(e) => setProfileForm({ ...profileForm, certifications: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Resume Summary</label>
            <textarea
              rows={3}
              value={profileForm.resumeSummary}
              onChange={(e) => setProfileForm({ ...profileForm, resumeSummary: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Resume Document (.pdf, .doc, .txt)</label>
            <input
              type="file"
              accept=".pdf,.doc,.docx,.txt"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  setProfileForm({ ...profileForm, resumeFileName: file.name });
                  setResumeFileName(file.name);
                }
              }}
              className="text-xs text-slate-600"
            />
            {profileForm.resumeFileName && (
              <p className="text-xs text-slate-500 mt-1 flex items-center gap-1">
                <FileText className="w-3.5 h-3.5" />
                Selected: {profileForm.resumeFileName}
              </p>
            )}
          </div>

          <div className="flex items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={savingProfile}
              className="px-5 py-2.5 bg-[#0F172A] text-white text-sm font-semibold rounded-lg hover:bg-[#1E1B4B] disabled:opacity-60 cursor-pointer"
            >
              {savingProfile ? 'Saving...' : 'Save Profile & Refresh Matches'}
            </button>
            <span className="text-[11px] text-slate-500 flex items-center gap-1">
              <Info className="w-3.5 h-3.5" />
              Scores are advisory indicators only.
            </span>
          </div>
        </form>
      )}

      {/* Job Details & Application Modal */}
      {selectedJob && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full p-6 max-h-[90vh] overflow-y-auto relative">
            <button
              type="button"
              onClick={() => setSelectedJob(null)}
              className="absolute top-4 right-4 p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <p className="text-xs text-slate-500">
              {selectedJob.businessName} · {selectedJob.employmentType} · {selectedJob.location}
            </p>
            <h3 className="font-display text-2xl font-bold text-[#0F172A] mt-1 mb-2">{selectedJob.title}</h3>
            <p className="text-sm text-slate-600 mb-4">{selectedJob.description}</p>
            <div className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-4 text-xs text-slate-700 space-y-1.5 mb-5">
              <p><strong>Skills:</strong> {selectedJob.skills.join(', ') || 'General'}</p>
              <p><strong>Qualifications:</strong> {selectedJob.qualifications || 'Relevant experience'}</p>
              <p><strong>Experience:</strong> {selectedJob.experience || 'Open'}</p>
              <p><strong>Compensation:</strong> {selectedJob.salaryRange || 'Competitive (INR)'}</p>
              {selectedJob.category && <p><strong>Category:</strong> {selectedJob.category}</p>}
            </div>
            <form onSubmit={handleApply} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
                <input
                  type="text"
                  value={applicantPhone}
                  onChange={(e) => setApplicantPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  required
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Cover Note</label>
                <textarea
                  rows={3}
                  value={coverNote}
                  onChange={(e) => setCoverNote(e.target.value)}
                  placeholder="Briefly explain why you are a great fit for this role..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                disabled={submittingApp}
                className="w-full py-2.5 bg-[#0F172A] text-white text-sm font-semibold rounded-lg hover:bg-[#1E1B4B] disabled:opacity-60 cursor-pointer"
              >
                {submittingApp ? 'Submitting...' : 'Submit Application'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
