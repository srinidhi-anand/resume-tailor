import React, { useEffect, useState } from 'react';
import { PROVIDERS, testConn, type Cfg, type Provider } from '@root/lib/llm';
import { TEMPLATES, type TemplateId } from '@root/lib/export';
import type { Contact, Link, LinkKind } from '@root/lib/contact';
import { importAndCleanResume, cleanRawResumeText } from '../../lib/resumeCleaner';
import { splitSections, splitBullets } from '@root/lib/verify';
import { buildPdf } from '@root/lib/export';
import { rebuildFromAcceptedDiffs, type BulletDiff } from '../../lib/tailorAdapter';

type Mode = 'review' | 'autopilot';

interface DraftJob {
    jobId: string;
    portal: string;
    title: string;
    company: string;
    route: 'portal_form' | 'direct_email';
    recipientEmail?: string | null;
    coverLetter?: string;
    baseBody?: string;
    tailoredBody?: string;
    base64Pdf?: string;
    fileName?: string;
    matchPct?: number;
    acceptedEditsCount?: number;
    rejectedHallucinations?: number;
    diffs?: BulletDiff[];
    requirements?: string[];
    missingSkills?: string[];
    tabId?: number;
}

interface TrackerItem {
    jobId: string;
    portal: string;
    title: string;
    company: string;
    route: string;
    matchPct?: number;
    appliedAt: string;
    attachedTailoredPdf?: boolean;
}


interface DraftJob {
    jobId: string;
    portal: string;
    title: string;
    company: string;
    route: 'portal_form' | 'direct_email';
    recipientEmail?: string | null;
    coverLetter?: string;
    tailoredBody?: string;
    jdText?: string;
    baseBody?: string;
    requirements?: string[];
    base64Pdf?: string;
    fileName?: string;
    matchPct?: number;
    acceptedEditsCount?: number;
    rejectedHallucinations?: number;
    diffs?: BulletDiff[];
    missingSkills?: string[];
    tabId?: number;
}

const DEFAULT_CONTACT: Contact = {
    name: '',
    email: '',
    phone: '',
    cc: '',
    location: '',
    links: [],
};

export default function App() {
    const [tab, setTab] = useState<'active' | 'tracker' | 'settings'>('active');
    const [mode, setMode] = useState<Mode>('review');
    const [draft, setDraft] = useState<DraftJob | null>(null);
    const [coverLetter, setCoverLetter] = useState('');
    const [recipientEmail, setRecipientEmail] = useState('');
    const [tracker, setTracker] = useState<TrackerItem[]>([]);
    const [status, setStatus] = useState<string>('');
    const [submitting, setSubmitting] = useState(false);
    const [previewView, setPreviewView] = useState<'letter' | 'diffs' | 'full'>('diffs');
    const [scanning, setScanning] = useState(false);
    const [manualJobUrl, setManualJobUrl] = useState('');
    const [confirmedSkills, setConfirmedSkills] = useState<string[]>([]);
    const [rewritingLetter, setRewritingLetter] = useState(false);


    // Settings state (persisted locally in chrome.storage.local)
    const [cfg, setCfg] = useState<Cfg>({
        provider: 'proxy',
        model: PROVIDERS.proxy.models[0]!,
        key: '',
    });
    const [contact, setContact] = useState<Contact>(DEFAULT_CONTACT);
    const [linksText, setLinksText] = useState<string>('');
    const [templateId, setTemplateId] = useState<TemplateId>('modern');
    const [minMatchPct, setMinMatchPct] = useState<number>(60);
    const [baseResume, setBaseResume] = useState<string>('');
    const [resumeSubTab, setResumeSubTab] = useState<'edit' | 'parsed'>('edit');
    const [tailoredBody, setTailoredBody] = useState('');

    useEffect(() => {
        chrome.storage.local.get(
            ['mode', 'tracker', 'cfg', 'contact', 'templateId', 'minMatchPct', 'baseResume'],
            (raw) => {
                const res = raw as {
                    mode?: Mode;
                    tracker?: TrackerItem[];
                    cfg?: Cfg;
                    contact?: Contact;
                    templateId?: TemplateId;
                    minMatchPct?: number;
                    baseResume?: string;
                };
                if (res.mode) setMode(res.mode);
                if (res.tracker) setTracker(res.tracker);
                if (res.cfg) setCfg(res.cfg);
                if (res.contact) {
                    setContact(res.contact);
                    setLinksText((res.contact.links || []).map((l) => l.url).join('\n'));
                }
                if (res.templateId) setTemplateId(res.templateId);
                if (typeof res.minMatchPct === 'number') setMinMatchPct(res.minMatchPct);
                if (res.baseResume) setBaseResume(res.baseResume);
            }
        );

        chrome.storage.session.get(['currentDraft'], (raw) => {
            const res = raw as { currentDraft?: DraftJob };
            if (res.currentDraft) loadDraft(res.currentDraft);
        });

        const listener = (msg: any) => {
            if (msg.type === 'DRAFT_READY') {
                loadDraft(msg.payload);
                setScanning(false)
            }
            if (msg.type === 'DRAFT_ERROR') {
                setStatus(`Error: ${msg.error}`);
                setScanning(false)
            }
        };
        chrome.runtime.onMessage.addListener(listener);
        return () => chrome.runtime.onMessage.removeListener(listener);
    }, []);

    function openInMemoryPdfPreview() {
        if (!draft?.base64Pdf) return;
        const binary = atob(draft.base64Pdf);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const blob = new Blob([bytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    function handleCleanPastedResume() {
        if (!baseResume.trim()) return;
        const { contact: extracted, body } = cleanRawResumeText(baseResume);
        const mergedLinks = mergeLinks(contact.links || [], extracted.links || []);
        const nextContact: Contact = {
            ...contact,
            name: contact.name || extracted.name || '',
            email: contact.email || extracted.email || '',
            cc: contact.cc || extracted.cc || '',
            phone: contact.phone || extracted.phone || '',
            location: contact.location || extracted.location || '',
            links: mergedLinks,
        };

        setBaseResume(body);
        setContact(nextContact);
        chrome.storage.local.set({ baseResume: body, contact: nextContact });

        setResumeSubTab('parsed');
        setStatus('Pasted resume cleaned & links saved!');
    }

    async function rewriteCoverLetterOnly() {
        if (!draft) return;
        setRewritingLetter(true);
        setStatus('Rewriting cover letter...');
        chrome.runtime.sendMessage(
            { type: 'REWRITE_COVER_LETTER', payload: { ...draft, tailoredBody } },
            (res) => {
                setRewritingLetter(false);
                if (res?.ok && res.coverLetter) {
                    setCoverLetter(res.coverLetter);
                    setDraft((prev) => (prev ? { ...prev, coverLetter: res.coverLetter } : null));
                    setStatus('Cover letter updated!');
                } else {
                    setStatus(`Error: ${res?.error || 'Cover letter rewrite failed'}`);
                }
            }
        );
    }



    // Import PDF / DOCX / TXT / MD file
    async function handleResumeFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
            setStatus('Importing & cleaning resume...');
            const { contact: extracted, body } = await importAndCleanResume(file);
            const mergedLinks = mergeLinks(contact.links || [], extracted.links || []);
            const nextContact: Contact = {
                ...contact,
                ...extracted,
                links: mergedLinks,
            };

            setBaseResume(body);
            setContact(nextContact);
            await chrome.storage.local.set({ baseResume: body, contact: nextContact });

            setResumeSubTab('parsed');
            setStatus(`Imported ${file.name} (${mergedLinks.length} links extracted & saved)!`);
        } catch (err: any) {
            setStatus(`Import error: ${err.message}`);
        }
    }

    // Preview Master PDF directly from Settings to verify formatting & justified text
    async function previewMasterPdf() {
        if (!baseResume.trim()) return;
        const blob = await buildPdf(contact, baseResume, templateId);
        const url = URL.createObjectURL(blob);
        window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    function loadDraft(d: DraftJob) {
        setDraft(d);
        setCoverLetter(
            d.coverLetter ||
            `Dear Hiring Manager,\n\nPlease find my tailored resume attached for the ${d.title} position at ${d.company}.\n\nSincerely,\n${contact.name || 'Candidate'}`
        );
        setRecipientEmail(d.recipientEmail || '');
        setStatus('');
        setTailoredBody(d.tailoredBody || '');
        setTab('active');
    }

    const parsedSections = splitSections(baseResume);
    const editableBulletsCount = splitBullets(parsedSections).length;

    async function rebuildAndPreviewTailoredPdf() {
        if (!draft || !tailoredBody.trim()) return;
        setStatus('Rebuilding PDF from your edited resume...');
        const pdfBlob = await buildPdf(contact, tailoredBody, templateId);
        const bytes = new Uint8Array(await pdfBlob.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]!);
        const updatedBase64 = btoa(binary);

        const updatedDraft = { ...draft, tailoredBody, base64Pdf: updatedBase64 };
        setDraft(updatedDraft);
        await chrome.storage.session.set({ currentDraft: updatedDraft });

        const url = URL.createObjectURL(pdfBlob);
        window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 15000);
        setStatus('PDF updated with your manual edits!');
    }

    function mergeLinks(existing: Link[], incoming: Link[]): Link[] {
        const map = new Map<string, Link>();
        for (const l of existing) {
            if (l.url.trim()) map.set(l.url.trim().toLowerCase(), l);
        }
        for (const l of incoming) {
            const key = l.url.trim().toLowerCase();
            if (key && !map.has(key)) map.set(key, l);
        }
        return Array.from(map.values());
    }

    function persistContact(nextContact: Contact) {
        setContact(nextContact);
        chrome.storage.local.set({ contact: nextContact });
    }

    function addLinkRow() {
        const next: Link = { id: `link-${Date.now()}`, kind: 'other', label: 'Portfolio', url: '' };
        persistContact({ ...contact, links: [...(contact.links || []), next] });
    }

    function updateLinkRow(idx: number, field: 'label' | 'url', val: string) {
        const updated = (contact.links || []).map((l, i) => {
            if (i !== idx) return l;
            const url = field === 'url' ? val : l.url;
            const kind: LinkKind = /linkedin/i.test(url)
                ? 'linkedin'
                : /github/i.test(url)
                    ? 'github'
                    : 'other';
            return { ...l, [field]: val, kind };
        });
        persistContact({ ...contact, links: updated });
    }

    function removeLinkRow(idx: number) {
        persistContact({
            ...contact,
            links: (contact.links || []).filter((_, i) => i !== idx),
        });
    }

    async function toggleMode(nextMode: Mode) {
        setMode(nextMode);
        await chrome.storage.local.set({ mode: nextMode });
    }

    async function handleApply(autoSubmit: boolean) {
        if (!draft) return;
        setSubmitting(true);
        setStatus(autoSubmit ? 'Preparing final PDF & submitting...' : 'Attaching tailored PDF to form...');

        let finalBase64Pdf = draft.base64Pdf;

        // If user edited tailoredBody manually, rebuild the PDF in RAM before dispatching
        if (tailoredBody.trim() && tailoredBody !== draft.tailoredBody) {
            const pdfBlob = await buildPdf(contact, tailoredBody, templateId);
            const bytes = new Uint8Array(await pdfBlob.arrayBuffer());
            let binary = '';
            for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]!);
            finalBase64Pdf = btoa(binary);
        }

        const updatedDraft: DraftJob = {
            ...draft,
            tailoredBody,
            base64Pdf: finalBase64Pdf,
            coverLetter,
            recipientEmail: draft.route === 'direct_email' ? recipientEmail : null,
        };

        chrome.runtime.sendMessage(
            { type: 'DISPATCH_APPLICATION', payload: { draft: updatedDraft, autoSubmit } },
            (res) => {
                setSubmitting(false);
                if (res?.ok) {
                    const badge = res.attachedTailoredPdf
                        ? 'Attached tailored PDF ✓'
                        : 'Submitted via saved portal profile (no custom file field shown)';
                    const actionLabel = autoSubmit ? 'Submitted' : 'Attached';
                    setStatus(`${actionLabel} • ${badge}`);

                    if (autoSubmit) {
                        setDraft(null);
                        setTailoredBody('');
                    }
                    chrome.storage.local.get(['tracker'], (raw) => {
                        const r = raw as { tracker?: TrackerItem[] };
                        setTracker(r.tracker || []);
                    });
                } else {
                    setStatus(`Error: ${res?.error || 'Application failed'}`);
                }
            }
        );

    }

    // 1. Clear current draft & stop any active scan
    async function clearActiveDraft() {
        await chrome.runtime.sendMessage({ type: 'CANCEL_SCAN' });
        await chrome.storage.session.remove('currentDraft');
        setScanning(false);
        setDraft(null);
        setTailoredBody('');
        setConfirmedSkills([]);
        setStatus('Cleared active job draft.');
    }

    // 2. Stop scan midway
    async function stopScanning() {
        await chrome.runtime.sendMessage({ type: 'CANCEL_SCAN' });
        setScanning(false);
        setStatus('Scan stopped.');
    }


    async function triggerManualScan(acceptLowConfidence = false) {
        setScanning(true);
        setStatus('Reading this tab and tailoring your resume...');
        const timeoutId = window.setTimeout(() => {
            setScanning(false);
            setStatus('This is taking too long. Check your connection, then scan again.');
        }, 120000);
        try {
            const res = await chrome.runtime.sendMessage({ type: 'SCAN_ACTIVE_TAB', acceptLowConfidence });
            if (res?.needsConfirm) {
                clearTimeout(timeoutId);
                setScanning(false);
                const go = window.confirm(
                    `This page may not be a job description:\n\n"${res.preview}..."\n\nTailor to it anyway? (Tip: select the job text on the page and scan again.)`
                );
                if (go) void triggerManualScan(true);
                else setStatus('Scan cancelled.');
                return;
            }
            if (!res?.ok) {
                clearTimeout(timeoutId);
                setScanning(false);
                setStatus(`Error: ${res?.error || 'Could not read this tab.'}`);
                return;
            }
            setStatus(`Found "${res.title}" (${res.source}). Tailoring...`);
        } catch (e: any) {
            clearTimeout(timeoutId);
            setScanning(false);
            setStatus(`Error: ${e?.message || 'Scan failed'}`);
        }
    }


    async function tailorFromUrl() {
        if (!manualJobUrl.trim()) return;
        setScanning(true);
        setStatus('Fetching job link & tailoring...');
        chrome.runtime.sendMessage({ type: 'TAILOR_BY_URL', url: manualJobUrl.trim() }, (res) => {
            if (!res?.ok) {
                setScanning(false);
                setStatus(`Error: ${res?.error || 'Could not fetch URL'}`);
            }
        });
    }

    // 5. Accept or Reject an individual suggested bullet rewrite & rebuild PDF in RAM
    async function toggleDiffAcceptance(diffId: string, accept: boolean) {
        if (!draft?.diffs || !draft.baseBody) return;
        const updatedDiffs = draft.diffs.map((d) => (d.id === diffId ? { ...d, accepted: accept } : d));

        const rebuilt = await rebuildFromAcceptedDiffs({
            baseBody: draft.baseBody,
            diffs: updatedDiffs,
            requirements: draft.requirements || [],
            contact,
            templateId,
            company: draft.company,
            jobTitle: draft.title,
        });

        const updatedDraft: DraftJob = {
            ...draft,
            diffs: updatedDiffs,
            tailoredBody: rebuilt.tailoredBody,
            base64Pdf: rebuilt.base64Pdf,
            matchPct: rebuilt.matchPct,
            missingSkills: rebuilt.missingSkills,
            acceptedEditsCount: updatedDiffs.filter((d) => d.accepted).length,
        };

        setDraft(updatedDraft);
        setTailoredBody(rebuilt.tailoredBody);
        await chrome.storage.session.set({ currentDraft: updatedDraft });
        setStatus(`${accept ? 'Accepted' : 'Rejected'} edit • Match is now ${rebuilt.matchPct}%`);
    }

    // 6. Toggle a missing JD skill that you actually possess so it's added to Skills
    function toggleConfirmedSkill(skill: string) {
        setConfirmedSkills((prev) =>
            prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]
        );
    }

    // 7. Re-tailor with keyword optimization boost
    async function retailorWithKeywords() {
        if (!draft) return;
        setScanning(true);
        setStatus('Re-tailoring with missing JD keywords...');
        chrome.runtime.sendMessage(
            {
                type: 'RETAILOR_DRAFT',
                payload: draft,
                boostKeywords: draft.missingSkills || [],
                confirmedSkills,
            },
            (res) => {
                setScanning(false);
                if (!res?.ok) setStatus(`Error: ${res?.error || 'Re-tailor failed'}`);
            }
        );
    }


    async function saveAndTestSettings() {
        try {
            setStatus('Testing LLM connection...');
            await testConn(cfg);

            const cleanLinks = (contact.links || []).filter((l) => l.url.trim());
            const nextContact: Contact = { ...contact, links: cleanLinks };
            setContact(nextContact);

            await chrome.storage.local.set({
                cfg,
                contact: nextContact,
                templateId,
                minMatchPct,
                baseResume,
            });
            setStatus('Connected & saved locally!');
        } catch (err: any) {
            setStatus(`Error: ${err.message}`);
        }
    }

    const inputStyle: React.CSSProperties = {
        width: '100%',
        boxSizing: 'border-box',
        marginTop: 4,
        padding: 8,
        borderRadius: 6,
        border: '1px solid #334155',
        background: '#0f172a',
        color: '#fff',
        fontSize: 12,
    };

    return (
        <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Header & Mode Switch */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 15 }}>TailorApply Co-Pilot</strong>
                <div style={{ display: 'flex', background: '#1e293b', borderRadius: 6, padding: 2 }}>
                    {(['review'] as Mode[]).map((m) => (
                        <button
                            key={m}
                            onClick={() => toggleMode(m)}
                            style={{
                                padding: '4px 8px',
                                fontSize: 11,
                                border: 'none',
                                borderRadius: 4,
                                cursor: 'pointer',
                                background: mode === m ? '#3b82f6' : 'transparent',
                                color: '#fff',
                                fontWeight: mode === m ? 600 : 400,
                            }}
                        >
                            {m === 'review' ? 'Review & Apply' : 'Auto-Pilot'}
                        </button>
                    ))}
                </div>
            </div>

            {/* Navigation Tabs */}
            <div style={{ display: 'flex', gap: 6, borderBottom: '1px solid #1e293b', paddingBottom: 8 }}>
                {(['active', 'tracker', 'settings'] as const).map((t) => (
                    <button
                        key={t}
                        onClick={() => setTab(t)}
                        style={{
                            flex: 1,
                            padding: 6,
                            fontSize: 12,
                            background: tab === t ? '#1e293b' : 'transparent',
                            color: tab === t ? '#38bdf8' : '#94a3b8',
                            border: '1px solid #1e293b',
                            borderRadius: 6,
                            cursor: 'pointer',
                            textTransform: 'capitalize',
                        }}
                    >
                        {t} {t === 'tracker' ? `(${tracker.length})` : ''}
                    </button>
                ))}
            </div>

            {status && (
                <div
                    style={{
                        padding: 8,
                        background: '#1e293b',
                        borderRadius: 6,
                        fontSize: 12,
                        color: status.startsWith('Error') ? '#f87171' : '#38bdf8',
                    }}
                >
                    {status}
                </div>
            )}
            {/* TAB 1: ACTIVE JOB REVIEW */}
            {/* TAB 1: ACTIVE JOB REVIEW */}
            {tab === 'active' && (
                <>
                    {/* Top Scan Control Bar (Always Available) */}
                    <div style={{ display: 'flex', gap: 6 }}>
                        <button
                            type="button"
                            onClick={() => triggerManualScan()}
                            disabled={scanning}
                            style={{
                                flex: 1,
                                padding: '7px 8px',
                                borderRadius: 6,
                                border: 'none',
                                background: '#2563eb',
                                color: '#fff',
                                fontWeight: 600,
                                fontSize: 11,
                                cursor: 'pointer',
                            }}
                        >
                            {scanning ? 'Scanning...' : draft ? 'Re-scan Tab' : 'Scan Active Tab'}
                        </button>

                        {scanning && (
                            <button
                                type="button"
                                onClick={stopScanning}
                                style={{
                                    padding: '7px 10px',
                                    borderRadius: 6,
                                    border: '1px solid #ef4444',
                                    background: '#450a0a',
                                    color: '#fca5a5',
                                    fontWeight: 600,
                                    fontSize: 11,
                                    cursor: 'pointer',
                                }}
                            >
                                Stop
                            </button>
                        )}

                        {draft && !scanning && (
                            <button
                                type="button"
                                onClick={clearActiveDraft}
                                style={{
                                    padding: '7px 10px',
                                    borderRadius: 6,
                                    border: '1px solid #475569',
                                    background: '#1e293b',
                                    color: '#cbd5e1',
                                    fontSize: 11,
                                    cursor: 'pointer',
                                }}
                            >
                                Clear
                            </button>
                        )}
                    </div>

                    {/* Paste Job Link Fallback (when portal scan is slow) */}
                    {!draft && (
                        <div style={{ display: 'flex', gap: 6 }}>
                            <input
                                placeholder="Or paste job link (https://...)"
                                value={manualJobUrl}
                                onChange={(e) => setManualJobUrl(e.target.value)}
                                style={{ ...inputStyle, marginTop: 0, flex: 1 }}
                            />
                            <button
                                type="button"
                                disabled={scanning || !manualJobUrl.trim()}
                                onClick={tailorFromUrl}
                                style={{
                                    padding: '0 10px',
                                    borderRadius: 6,
                                    border: '1px solid #38bdf8',
                                    background: '#0f172a',
                                    color: '#38bdf8',
                                    fontWeight: 600,
                                    fontSize: 11,
                                    cursor: 'pointer',
                                }}
                            >
                                Fetch
                            </button>
                        </div>
                    )}

                    {!draft ? (
                        <div style={{ padding: 16, textAlign: 'center', color: '#94a3b8', fontSize: 12 }}>
                            Open any job on <strong>Hirist, Instahyre, Naukri, LinkedIn, or Himalayas</strong>,
                            click <strong>Scan Active Tab</strong>, or paste a direct job link above.
                        </div>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                            {/* Job Header Card + Re-Tailor Button */}
                            <div style={{ background: '#1e293b', padding: 10, borderRadius: 8 }}>
                                <div
                                    style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        fontSize: 11,
                                        color: '#38bdf8',
                                        textTransform: 'uppercase',
                                    }}
                                >
                                    <span>
                                        {draft.portal} •{' '}
                                        {draft.route === 'direct_email' ? 'Direct Email' : 'Portal Form'}
                                    </span>
                                    {typeof draft.matchPct === 'number' && (
                                        <strong style={{ color: draft.matchPct >= 75 ? '#4ade80' : '#fbbf24' }}>
                                            {draft.matchPct}% Match
                                        </strong>
                                    )}
                                </div>
                                <div style={{ fontWeight: 600, fontSize: 14, marginTop: 4 }}>{draft.title}</div>
                                <div style={{ fontSize: 12, color: '#94a3b8' }}>{draft.company}</div>

                                <div
                                    style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        marginTop: 8,
                                        gap: 6,
                                    }}
                                >
                                    <button
                                        type="button"
                                        disabled={scanning}
                                        onClick={retailorWithKeywords}
                                        style={{
                                            padding: '4px 8px',
                                            fontSize: 11,
                                            borderRadius: 4,
                                            border: '1px solid #10b981',
                                            background: '#064e3b',
                                            color: '#6ee7b7',
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        ↻ Re-Tailor & Boost Match
                                    </button>

                                    {draft.base64Pdf && (
                                        <button
                                            type="button"
                                            onClick={openInMemoryPdfPreview}
                                            style={{
                                                padding: '4px 8px',
                                                fontSize: 11,
                                                borderRadius: 4,
                                                border: '1px solid #475569',
                                                background: '#0f172a',
                                                color: '#e2e8f0',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            Inspect PDF ↗
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Sub-view Switcher */}
                            <div style={{ display: 'flex', gap: 4, background: '#1e293b', padding: 3, borderRadius: 6 }}>
                                {(
                                    [
                                        {
                                            id: 'diffs',
                                            label: `Edits (${draft.diffs?.filter((d) => d.accepted).length ?? 0}/${draft.diffs?.length ?? 0})`,
                                        },
                                        { id: 'letter', label: 'Cover Letter' },
                                        { id: 'full', label: 'Edit Resume' },
                                    ] as const
                                ).map((sub) => (
                                    <button
                                        key={sub.id}
                                        onClick={() => setPreviewView(sub.id)}
                                        style={{
                                            flex: 1,
                                            padding: '5px 4px',
                                            fontSize: 11,
                                            border: 'none',
                                            borderRadius: 4,
                                            cursor: 'pointer',
                                            background: previewView === sub.id ? '#334155' : 'transparent',
                                            color: previewView === sub.id ? '#fff' : '#94a3b8',
                                            fontWeight: previewView === sub.id ? 600 : 400,
                                        }}
                                    >
                                        {sub.label}
                                    </button>
                                ))}
                            </div>

                            {/* SUB-VIEW A: ACCEPT / REJECT INDIVIDUAL BULLET EDITS + MISSING KEYWORDS */}
                            {previewView === 'diffs' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 270, overflowY: 'auto' }}>
                                    {draft.missingSkills && draft.missingSkills.length > 0 && (
                                        <div style={{ fontSize: 11, background: '#1e293b', padding: 8, borderRadius: 6 }}>
                                            <div style={{ color: '#fbbf24', fontWeight: 600, marginBottom: 4 }}>
                                                Missing JD Keywords (click ones you have, then Re-Tailor):
                                            </div>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                                {draft.missingSkills.map((sk) => {
                                                    const selected = confirmedSkills.includes(sk);
                                                    return (
                                                        <button
                                                            key={sk}
                                                            type="button"
                                                            onClick={() => toggleConfirmedSkill(sk)}
                                                            style={{
                                                                padding: '2px 6px',
                                                                fontSize: 10,
                                                                borderRadius: 4,
                                                                border: `1px solid ${selected ? '#10b981' : '#475569'}`,
                                                                background: selected ? '#065f46' : '#0f172a',
                                                                color: selected ? '#a7f3d0' : '#cbd5e1',
                                                                cursor: 'pointer',
                                                            }}
                                                        >
                                                            {selected ? '✓ ' : '+ '}
                                                            {sk}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    )}

                                    {!draft.diffs || draft.diffs.length === 0 ? (
                                        <div style={{ fontSize: 12, color: '#94a3b8', padding: 12, textAlign: 'center' }}>
                                            No bullet rewrites suggested. Click <strong>Re-Tailor & Boost Match</strong> to
                                            optimize further.
                                        </div>
                                    ) : (
                                        draft.diffs.map((d) => (
                                            <div
                                                key={d.id}
                                                style={{
                                                    background: '#1e293b',
                                                    padding: 8,
                                                    borderRadius: 6,
                                                    fontSize: 11,
                                                    opacity: d.accepted ? 1 : 0.65,
                                                    border: `1px solid ${d.accepted ? '#1e3a8a' : '#334155'}`,
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: 5,
                                                }}
                                            >
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                    <span style={{ color: '#38bdf8', fontWeight: 600 }}>
                                                        {d.section} {d.req ? `• "${d.req}"` : ''}
                                                    </span>
                                                    <div style={{ display: 'flex', gap: 4 }}>
                                                        <button
                                                            type="button"
                                                            onClick={() => toggleDiffAcceptance(d.id, true)}
                                                            style={{
                                                                padding: '2px 6px',
                                                                fontSize: 10,
                                                                borderRadius: 4,
                                                                border: 'none',
                                                                cursor: 'pointer',
                                                                background: d.accepted ? '#16a34a' : '#334155',
                                                                color: '#fff',
                                                            }}
                                                        >
                                                            Accept
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => toggleDiffAcceptance(d.id, false)}
                                                            style={{
                                                                padding: '2px 6px',
                                                                fontSize: 10,
                                                                borderRadius: 4,
                                                                border: 'none',
                                                                cursor: 'pointer',
                                                                background: !d.accepted ? '#dc2626' : '#334155',
                                                                color: '#fff',
                                                            }}
                                                        >
                                                            Reject
                                                        </button>
                                                    </div>
                                                </div>
                                                <div style={{ color: '#f87171', textDecoration: 'line-through' }}>
                                                    - {d.before}
                                                </div>
                                                <div style={{ color: d.accepted ? '#4ade80' : '#94a3b8' }}>+ {d.after}</div>
                                            </div>
                                        ))
                                    )}
                                </div>
                            )}

                            {/* SUB-VIEW B: COVER LETTER / EMAIL */}
                            {previewView === 'letter' && (
                                <>
                                    {draft.route === 'direct_email' && (
                                        <div>
                                            <label style={{ fontSize: 11, color: '#94a3b8' }}>Recipient HR Email</label>
                                            <input
                                                value={recipientEmail}
                                                onChange={(e) => setRecipientEmail(e.target.value)}
                                                style={inputStyle}
                                            />
                                        </div>
                                    )}
                                    <div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <label style={{ fontSize: 11, color: '#94a3b8' }}>
                                                {draft.route === 'direct_email'
                                                    ? 'Email Body / Cover Letter'
                                                    : 'Tailored Cover Letter'}
                                            </label>
                                            <button
                                                type="button"
                                                disabled={rewritingLetter}
                                                onClick={rewriteCoverLetterOnly}
                                                style={{
                                                    padding: '3px 8px',
                                                    fontSize: 11,
                                                    borderRadius: 4,
                                                    border: '1px solid #38bdf8',
                                                    background: '#0f172a',
                                                    color: '#38bdf8',
                                                    fontWeight: 600,
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                {rewritingLetter ? 'Rewriting...' : '↻ Rewrite Cover Letter'}
                                            </button>
                                        </div>
                                        <textarea
                                            rows={7}
                                            value={coverLetter}
                                            onChange={(e) => setCoverLetter(e.target.value)}
                                            style={inputStyle}
                                        />
                                    </div>
                                </>
                            )}


                            {/* SUB-VIEW C: EDITABLE TAILORED RESUME + LIVE PDF PREVIEW */}
                            {previewView === 'full' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span style={{ fontSize: 11, color: '#94a3b8' }}>
                                            Manual Resume Editor
                                        </span>
                                        <button
                                            type="button"
                                            onClick={rebuildAndPreviewTailoredPdf}
                                            style={{
                                                padding: '3px 8px',
                                                fontSize: 11,
                                                borderRadius: 4,
                                                border: '1px solid #38bdf8',
                                                background: '#0f172a',
                                                color: '#38bdf8',
                                                fontWeight: 600,
                                                cursor: 'pointer',
                                            }}
                                        >
                                            Save Edits & Preview PDF ↗
                                        </button>
                                    </div>
                                    <textarea
                                        rows={11}
                                        value={tailoredBody}
                                        onChange={(e) => setTailoredBody(e.target.value)}
                                        style={{
                                            ...inputStyle,
                                            marginTop: 0,
                                            fontFamily: 'monospace',
                                            lineHeight: 1.4,
                                        }}
                                    />
                                </div>
                            )}

                            {/* Final Submit Actions */}
                            <div style={{ display: 'flex', gap: 8 }}>
                                {draft.route === 'portal_form' && (
                                    <button
                                        disabled={submitting}
                                        onClick={() => handleApply(false)}
                                        style={{
                                            flex: 1,
                                            padding: 10,
                                            borderRadius: 6,
                                            border: '1px solid #3b82f6',
                                            background: 'transparent',
                                            color: '#38bdf8',
                                            fontWeight: 600,
                                            fontSize: 12,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        Attach PDF Only
                                    </button>
                                )}
                                <button
                                    disabled={submitting}
                                    onClick={() => handleApply(true)}
                                    style={{
                                        flex: 1,
                                        padding: 10,
                                        borderRadius: 6,
                                        border: 'none',
                                        background: '#2563eb',
                                        color: '#fff',
                                        fontWeight: 600,
                                        fontSize: 12,
                                        cursor: 'pointer',
                                    }}
                                >
                                    {draft.route === 'direct_email' ? 'Send Email + PDF' : 'Approve & Submit'}
                                </button>
                            </div>
                        </div>
                    )}
                </>
            )}

            {/* TAB 2: TRACKER */}
            {tab === 'tracker' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {tracker.length === 0 ? (
                        <div style={{ color: '#94a3b8', fontSize: 12, textAlign: 'center', padding: 16 }}>
                            No applications logged yet.
                        </div>
                    ) : (
                        tracker.map((item) => (
                            <div key={item.jobId} style={{ background: '#1e293b', padding: 10, borderRadius: 6 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <div style={{ fontWeight: 600, fontSize: 13 }}>{item.title}</div>
                                    <span
                                        style={{
                                            fontSize: 10,
                                            padding: '2px 6px',
                                            borderRadius: 4,
                                            background: item.attachedTailoredPdf ? '#064e3b' : '#334155',
                                            color: item.attachedTailoredPdf ? '#6ee7b7' : '#cbd5e1',
                                            fontWeight: 600,
                                        }}
                                    >
                                        {item.attachedTailoredPdf ? 'Tailored PDF ✓' : 'Portal Profile'}
                                    </span>
                                </div>
                                <div style={{ fontSize: 11, color: '#94a3b8' }}>
                                    {item.company} • {item.portal} •{' '}
                                    {item.route === 'direct_email' ? 'Email' : 'Portal'}
                                </div>
                                <div style={{ fontSize: 10, color: '#64748b', marginTop: 4 }}>
                                    {new Date(item.appliedAt).toLocaleString()}
                                </div>
                            </div>
                        ))

                    )}
                </div>
            )}

            {/* TAB 3: SETTINGS */}
            {tab === 'settings' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {/* 1. LLM Provider & Model */}
                    <div>
                        <label style={{ fontSize: 11, color: '#94a3b8' }}>LLM Provider</label>
                        <select
                            value={cfg.provider}
                            onChange={(e) => {
                                const p = e.target.value as Provider;
                                setCfg({ provider: p, model: PROVIDERS[p].models[0]!, key: cfg.key });
                            }}
                            style={inputStyle}
                        >
                            {(Object.keys(PROVIDERS) as Provider[]).map((p) => (
                                <option key={p} value={p}>
                                    {PROVIDERS[p].label}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div style={{ display: 'flex', gap: 6 }}>
                        <div style={{ flex: 1 }}>
                            <label style={{ fontSize: 11, color: '#94a3b8' }}>Model</label>
                            <input
                                list="model-suggestions"
                                value={cfg.model}
                                onChange={(e) => setCfg({ ...cfg, model: e.target.value })}
                                style={inputStyle}
                            />
                            <datalist id="model-suggestions">
                                {PROVIDERS[cfg.provider].models.map((m) => (
                                    <option key={m} value={m} />
                                ))}
                            </datalist>
                        </div>
                        <div style={{ width: 85 }}>
                            <label style={{ fontSize: 11, color: '#94a3b8' }}>Auto Min %</label>
                            <input
                                type="number"
                                min={0}
                                max={100}
                                value={minMatchPct}
                                onChange={(e) => setMinMatchPct(Number(e.target.value))}
                                style={inputStyle}
                            />
                        </div>
                    </div>

                    {PROVIDERS[cfg.provider].needsKey && (
                        <div>
                            <label style={{ fontSize: 11, color: '#94a3b8' }}>
                                {PROVIDERS[cfg.provider].hint}
                            </label>
                            <input
                                type="password"
                                value={cfg.key}
                                onChange={(e) => setCfg({ ...cfg, key: e.target.value })}
                                placeholder="Paste API key..."
                                style={inputStyle}
                            />
                        </div>
                    )}

                    {/* 2. PDF Template */}
                    <div>
                        <label style={{ fontSize: 11, color: '#94a3b8' }}>PDF Template</label>
                        <select
                            value={templateId}
                            onChange={(e) => setTemplateId(e.target.value as TemplateId)}
                            style={inputStyle}
                        >
                            {(Object.keys(TEMPLATES) as TemplateId[]).map((id) => (
                                <option key={id} value={id}>
                                    {TEMPLATES[id].label}
                                </option>
                            ))}
                        </select>
                    </div>

                    {/* 3. Import Master Resume File (PDF, DOCX, TXT, MD) */}
                    <div style={{ background: '#1e293b', padding: 10, borderRadius: 6 }}>
                        <label style={{ fontSize: 11, color: '#38bdf8', fontWeight: 600, display: 'block' }}>
                            Option A: Import Master Resume File (PDF / DOCX / TXT / MD)
                        </label>
                        <input
                            type="file"
                            accept=".pdf,.docx,.txt,.md"
                            onChange={handleResumeFileUpload}
                            style={{ marginTop: 6, fontSize: 11, color: '#cbd5e1', width: '100%' }}
                        />
                    </div>

                    {/* 4. PDF Header Contact */}
                    <div>
                        <label style={{ fontSize: 11, color: '#94a3b8' }}>PDF Header Contact</label>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 4 }}>
                            <input
                                placeholder="Full Name"
                                value={contact.name}
                                onChange={(e) => setContact({ ...contact, name: e.target.value })}
                                style={{ ...inputStyle, marginTop: 0 }}
                            />
                            <input
                                placeholder="Email"
                                value={contact.email}
                                onChange={(e) => setContact({ ...contact, email: e.target.value })}
                                style={{ ...inputStyle, marginTop: 0 }}
                            />
                            <input
                                placeholder="Country Code (+91)"
                                value={contact.cc}
                                onChange={(e) => setContact({ ...contact, cc: e.target.value })}
                                style={{ ...inputStyle, marginTop: 0 }}
                            />
                            <input
                                placeholder="Phone"
                                value={contact.phone}
                                onChange={(e) => setContact({ ...contact, phone: e.target.value })}
                                style={{ ...inputStyle, marginTop: 0 }}
                            />
                        </div>
                        <input
                            placeholder="Location (e.g., Chennai, India)"
                            value={contact.location}
                            onChange={(e) => setContact({ ...contact, location: e.target.value })}
                            style={inputStyle}
                        />
                    </div>

                    {/* 5. Clickable Profile Links */}
                    <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <label style={{ fontSize: 11, color: '#94a3b8' }}>
                                Profile Links (Clickable in PDF)
                            </label>
                            <button
                                type="button"
                                onClick={addLinkRow}
                                style={{
                                    padding: '2px 8px',
                                    fontSize: 11,
                                    borderRadius: 4,
                                    border: '1px solid #38bdf8',
                                    background: 'transparent',
                                    color: '#38bdf8',
                                    cursor: 'pointer',
                                }}
                            >
                                + Add Link
                            </button>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                            {contact.links.map((lk, idx) => (
                                <div key={lk.id} style={{ display: 'flex', gap: 4 }}>
                                    <input
                                        placeholder="Label (LinkedIn)"
                                        value={lk.label}
                                        onChange={(e) => updateLinkRow(idx, 'label', e.target.value)}
                                        style={{ ...inputStyle, marginTop: 0, width: 90 }}
                                    />
                                    <input
                                        placeholder="https://..."
                                        value={lk.url}
                                        onChange={(e) => updateLinkRow(idx, 'url', e.target.value)}
                                        style={{ ...inputStyle, marginTop: 0, flex: 1 }}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => removeLinkRow(idx)}
                                        style={{
                                            padding: '0 8px',
                                            borderRadius: 6,
                                            border: '1px solid #475569',
                                            background: '#1e293b',
                                            color: '#f87171',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        ×
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* 6. Master Resume Body: Paste / Edit vs Parsed Preview */}
                    <div>
                        <div
                            style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                marginBottom: 4,
                            }}
                        >
                            <label style={{ fontSize: 11, color: '#94a3b8' }}>
                                Option B: Paste / Edit Master Resume
                            </label>
                            <div style={{ display: 'flex', gap: 4 }}>
                                <button
                                    type="button"
                                    onClick={() => setResumeSubTab('edit')}
                                    style={{
                                        padding: '2px 6px',
                                        fontSize: 10,
                                        borderRadius: 4,
                                        border: 'none',
                                        cursor: 'pointer',
                                        background: resumeSubTab === 'edit' ? '#3b82f6' : '#1e293b',
                                        color: '#fff',
                                    }}
                                >
                                    Raw Text
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setResumeSubTab('parsed')}
                                    style={{
                                        padding: '2px 6px',
                                        fontSize: 10,
                                        borderRadius: 4,
                                        border: 'none',
                                        cursor: 'pointer',
                                        background: resumeSubTab === 'parsed' ? '#3b82f6' : '#1e293b',
                                        color: '#fff',
                                    }}
                                >
                                    Parsed Preview ({parsedSections.length})
                                </button>
                            </div>
                        </div>

                        {resumeSubTab === 'edit' ? (
                            <>
                                <textarea
                                    rows={7}
                                    value={baseResume}
                                    onChange={(e) => setBaseResume(e.target.value)}
                                    placeholder="Paste your resume body here (SUMMARY, SKILLS, EXPERIENCE, PROJECTS, EDUCATION)..."
                                    style={inputStyle}
                                />
                                <button
                                    type="button"
                                    onClick={handleCleanPastedResume}
                                    style={{
                                        marginTop: 6,
                                        width: '100%',
                                        padding: 6,
                                        borderRadius: 6,
                                        border: '1px solid #475569',
                                        background: '#1e293b',
                                        color: '#38bdf8',
                                        fontSize: 11,
                                        cursor: 'pointer',
                                    }}
                                >
                                    Auto-Clean Pasted Text (Merge Broken Lines & Strip Footers)
                                </button>
                            </>
                        ) : (
                            <div
                                style={{
                                    background: '#020617',
                                    border: '1px solid #334155',
                                    borderRadius: 6,
                                    padding: 8,
                                    maxHeight: 220,
                                    overflowY: 'auto',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 8,
                                }}
                            >
                                <div
                                    style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        fontSize: 11,
                                        color: '#10b981',
                                        borderBottom: '1px solid #1e293b',
                                        paddingBottom: 4,
                                    }}
                                >
                                    <span>
                                        {parsedSections.length} sections • {editableBulletsCount} AI-editable bullets
                                    </span>
                                    <button
                                        type="button"
                                        onClick={previewMasterPdf}
                                        style={{
                                            padding: '2px 6px',
                                            fontSize: 10,
                                            borderRadius: 4,
                                            border: '1px solid #38bdf8',
                                            background: 'transparent',
                                            color: '#38bdf8',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        Preview PDF ↗
                                    </button>
                                </div>

                                {parsedSections.length === 0 ? (
                                    <div style={{ fontSize: 11, color: '#64748b', textAlign: 'center', padding: 10 }}>
                                        No sections parsed yet. Import a file or paste resume text.
                                    </div>
                                ) : (
                                    parsedSections.map((sec, idx) => (
                                        <div key={idx} style={{ fontSize: 11 }}>
                                            <div style={{ fontWeight: 700, color: '#38bdf8', marginBottom: 2 }}>
                                                {sec.name.toUpperCase()}
                                            </div>
                                            <div
                                                style={{
                                                    color: '#cbd5e1',
                                                    whiteSpace: 'pre-wrap',
                                                    textAlign: 'justify',
                                                    lineHeight: 1.4,
                                                }}
                                            >
                                                {sec.body}
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        )}
                    </div>

                    {/* 7. Save Button */}
                    <button
                        onClick={saveAndTestSettings}
                        style={{
                            padding: 10,
                            borderRadius: 6,
                            border: 'none',
                            background: '#10b981',
                            color: '#0f172a',
                            fontWeight: 600,
                            fontSize: 12,
                            cursor: 'pointer',
                        }}
                    >
                        Test & Save Local Profile
                    </button>
                </div>
            )}
        </div>
    );
}
