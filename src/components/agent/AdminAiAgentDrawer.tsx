import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  ArrowUp,
  X,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Key,
  Settings2,
  Trash2,
  Eye,
  EyeOff,
  ExternalLink,
  RefreshCw,
  Check,
  Copy,
  Mic,
  MicOff,
  Plus,
  RotateCcw,
  Maximize2,
  Minimize2,
  Minus,
  Volume2,
  VolumeX,
  ImagePlus,
  AlertTriangle
} from 'lucide-react';
import { Institution, Profile, Language } from '../../types';
import { getAuthHeaders } from '../../supabase';
import { requestManager } from '../../services/RequestManager';
import { CacheService } from '../../services/cacheService';
import type { AutopilotPayload } from './VisualAutopilotOverlay';

// Local Web Speech API structural typings (safe across all TS lib configs)
interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}
interface SpeechRecognitionErrorEventLike {
  error: string;
}
interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

const getSpeechRecognitionConstructor = (): (new () => SpeechRecognitionInstance) | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
};

// ========================================================
// ZERO-DEPENDENCY SUBTLE WEB AUDIO FEEDBACK HELPER
// ========================================================
let sharedAudioCtx: AudioContext | null = null;

function playUiTone(kind: 'on' | 'send' | 'done' | 'off'): void {
  try {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }

    const ctx = sharedAudioCtx;
    const now = ctx.currentTime;

    const scheduleNote = (freq: number, startOffset: number, duration: number, peakGain = 0.04) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.linearRampToValueAtTime(peakGain, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.01);
    };

    if (kind === 'on') {
      scheduleNote(520, 0, 0.09, 0.04);
      scheduleNote(680, 0.075, 0.11, 0.038);
    } else if (kind === 'send') {
      scheduleNote(610, 0, 0.085, 0.035);
    } else if (kind === 'done') {
      scheduleNote(660, 0, 0.085, 0.035);
      scheduleNote(830, 0.07, 0.12, 0.035);
    } else if (kind === 'off') {
      scheduleNote(520, 0, 0.09, 0.038);
      scheduleNote(360, 0.075, 0.12, 0.035);
    }
  } catch {
    // Gracefully ignore audio context restrictions
  }
}

// ========================================================
// VOICE STOP PHRASE DETECTION & TEXT NORMALIZATION
// ========================================================
const normalizeBanglaVoiceText = (raw: string): string =>
  raw
    .replace(/\u09AF\u09BC/g, 'য়')
    .replace(/\u09A1\u09BC/g, 'ড়')
    .replace(/\u09A2\u09BC/g, 'ঢ়')
    .replace(/[।.,!?;:'"()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const BANGLA_STOP_PHRASES = [
  'কাজ শেষ',
  'অফ থাকো',
  'বন্ধ করো',
  'ভয়েস অফ',
  'থামো',
  'আর লাগবে না'
].map(normalizeBanglaVoiceText);

const isStopVoicePhrase = (rawTranscript: string): boolean => {
  const normalized = normalizeBanglaVoiceText(rawTranscript);
  if (!normalized) return false;

  for (const phrase of BANGLA_STOP_PHRASES) {
    if (normalized === phrase || normalized.includes(phrase)) {
      return true;
    }
  }

  // English stop commands with word boundary check so words like "office" do not trigger
  if (/\b(stop|off)\b/i.test(normalized)) {
    const wordCount = normalized.split(' ').filter(Boolean).length;
    if (wordCount <= 3) return true;
  }

  return false;
};

type LocalScrollDirection = 'down' | 'up' | null;

const detectLocalScrollCommand = (rawTranscript: string): LocalScrollDirection => {
  const normalized = normalizeBanglaVoiceText(rawTranscript);
  if (!normalized || normalized.length > 40) return null;

  if (
    /^(নিচে\s*স্ক্রল\s*করো|নিচে\s*স্ক্রল|নিচে\s*যাও|নিচের\s*দিকে\s*যাও|একটু\s*নিচে\s*যাও|scroll\s*down)$/i.test(
      normalized
    )
  ) {
    return 'down';
  }
  if (
    /^(উপরে\s*যাও|উপরে\s*স্ক্রল\s*করো|উপরে\s*স্ক্রল|উপরের\s*দিকে\s*যাও|একটু\s*উপরে\s*যাও|scroll\s*up)$/i.test(
      normalized
    )
  ) {
    return 'up';
  }
  return null;
};

const executeLocalScroll = (direction: 'down' | 'up'): void => {
  const delta = direction === 'down' ? 450 : -450;
  try {
    window.scrollBy({ top: delta, behavior: 'smooth' });
    // Also scroll any active scrollable main workspace container (outside the AI drawer)
    const mainContainers = Array.from(
      document.querySelectorAll<HTMLElement>('main, [data-scroll-container="true"]')
    );
    for (const el of mainContainers) {
      if (el.closest('[data-deenora-agent-ui="true"]')) continue;
      if (el.scrollHeight > el.clientHeight + 20) {
        el.scrollBy({ top: delta, behavior: 'smooth' });
      }
    }
  } catch {
    // Ignore scroll errors
  }
};

const stripMarkdownForSpeech = (raw: string): string =>
  raw
    .replace(/[*_`#~>]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);

// ========================================================
// MESSAGE PAYLOAD INTERFACES
// ========================================================
export type MessageType =
  | 'text'
  | 'tool_timeline'
  | 'confirmation'
  | 'result'
  | 'clarification'
  | 'error'
  | 'quota_exceeded'
  | 'ui_card';

export interface MarksPreviewRow {
  student_id: string | null;
  roll: string;
  student_name: string;
  matched: boolean;
  ocr_name: string;
  marks_obtained: number;
  cq_marks: number | null;
  mcq_marks: number | null;
  uncertain: boolean;
}

export interface MarksPreviewCardData {
  card_type: 'marks_preview';
  exam_id: string;
  exam_name: string;
  subject_id: string;
  subject_name: string;
  class_id: string;
  class_name: string;
  full_marks: number | null;
  rows: MarksPreviewRow[];
  available_students: Array<{ id: string; roll: string; student_name: string }>;
}

export interface AdmissionPreviewRow {
  name: string;
  name_en?: string | null;
  class_id: string | null;
  class_name?: string | null;
  class_resolved: boolean;
  roll?: number | string | null;
  guardian_name?: string | null;
  mother_name?: string | null;
  guardian_phone?: string | null;
  address?: string | null;
  date_of_birth?: string | null;
  blood_group?: string | null;
  gender?: string | null;
  admission_number?: string | null;
  registration_number?: string | null;
}

export interface AdmissionPreviewCardData {
  card_type: 'admission_preview';
  available_classes: Array<{ id: string; class_name: string }>;
  remaining_quota: number | null;
  student_limit: number | null;
  rows: AdmissionPreviewRow[];
}

export type UiCardPayload = MarksPreviewCardData | AdmissionPreviewCardData;

interface AttachedImageState {
  previewUrl: string;
  mimeType: 'image/jpeg';
  base64: string;
  name: string;
}

const DEFAULT_IMAGE_PROMPT =
  'এই ছবির তথ্য (নম্বরশিট অথবা শিক্ষার্থীর ভর্তির তথ্য) রিড করে প্রিভিউ বা সম্পন্ন করো।';

async function compressImageFile(file: File): Promise<AttachedImageState> {
  const MAX_DIM = 1400;
  const QUALITY = 0.82;

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('ছবিটি পড়া যায়নি।'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ছবিটি লোড করা যায়নি।'));
      img.onload = () => {
        try {
          let width = img.naturalWidth || img.width;
          let height = img.naturalHeight || img.height;
          if (!width || !height) {
            reject(new Error('সঠিক ছবির সাইজ পাওয়া যায়নি।'));
            return;
          }
          if (width > MAX_DIM || height > MAX_DIM) {
            const ratio = Math.min(MAX_DIM / width, MAX_DIM / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('ছবি প্রসেস করা সম্ভব হয়নি।'));
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', QUALITY);
          const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
          resolve({
            previewUrl: dataUrl,
            mimeType: 'image/jpeg',
            base64,
            name: file.name || 'image.jpg'
          });
        } catch {
          reject(new Error('ছবি কমপ্রেস করতে সমস্যা হয়েছে।'));
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

interface MarksPreviewCardProps {
  card: MarksPreviewCardData;
  isDark: boolean;
  instituteId?: string;
  onSuccess: (payload: { reply: string; autopilot?: AutopilotPayload }) => void;
}

const MarksPreviewCard: React.FC<MarksPreviewCardProps> = ({
  card,
  isDark,
  instituteId,
  onSuccess
}) => {
  const [rows, setRows] = useState<MarksPreviewRow[]>(() =>
    (card.rows || []).map((r) => ({ ...r }))
  );
  const [saving, setSaving] = useState(false);
  const [savedCount, setSavedCount] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const validRowCount = useMemo(
    () =>
      rows.filter(
        (r) =>
          Boolean(r.student_id) &&
          Number.isFinite(Number(r.marks_obtained)) &&
          Number(r.marks_obtained) >= 0
      ).length,
    [rows]
  );

  const handleStudentChange = (idx: number, studentId: string) => {
    const matchedStudent = card.available_students.find((s) => s.id === studentId);
    setRows((prev) =>
      prev.map((row, i) =>
        i === idx
          ? {
              ...row,
              student_id: matchedStudent ? matchedStudent.id : null,
              matched: Boolean(matchedStudent),
              roll: matchedStudent ? matchedStudent.roll : row.roll,
              student_name: matchedStudent ? matchedStudent.student_name : row.ocr_name
            }
          : row
      )
    );
  };

  const handleMarksChange = (idx: number, rawVal: string) => {
    const num = rawVal === '' ? NaN : Number(rawVal);
    setRows((prev) =>
      prev.map((row, i) =>
        i === idx ? { ...row, marks_obtained: num, uncertain: false } : row
      )
    );
  };

  const handleRemoveRow = (idx: number) => {
    setRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async () => {
    if (!instituteId || saving || savedCount !== null) return;
    const payloadRows = rows
      .filter(
        (r) =>
          Boolean(r.student_id) &&
          Number.isFinite(Number(r.marks_obtained)) &&
          Number(r.marks_obtained) >= 0
      )
      .map((r) => ({
        student_id: r.student_id!,
        marks_obtained: Number(r.marks_obtained),
        ...(r.cq_marks !== null && r.cq_marks !== undefined && Number.isFinite(Number(r.cq_marks))
          ? { cq_marks: Number(r.cq_marks) }
          : {}),
        ...(r.mcq_marks !== null && r.mcq_marks !== undefined && Number.isFinite(Number(r.mcq_marks))
          ? { mcq_marks: Number(r.mcq_marks) }
          : {})
      }));

    if (payloadRows.length === 0) {
      setErrorMsg('অন্তত একজন শিক্ষার্থীর সঠিক নম্বর ও নাম নির্বাচন করুন।');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          instituteId,
          directAction: 'save_marks_batch',
          payload: {
            exam_id: card.exam_id,
            subject_id: card.subject_id,
            rows: payloadRows
          }
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setErrorMsg(data?.reply || 'নম্বর সেভ করতে সমস্যা হয়েছে।');
        return;
      }
      const count = Number(data.saved_count ?? payloadRows.length);
      setSavedCount(count);
      onSuccess({
        reply: data.reply || 'সফলভাবে সব শিক্ষার্থীর নম্বর রেজাল্ট শিটে সেভ করা হয়েছে।',
        autopilot: data.autopilot
      });
    } catch {
      setErrorMsg('সার্ভারে সংযোগ বিচ্ছিন্ন হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={`rounded-xl border p-3 space-y-2.5 font-solaiman ${
        isDark
          ? 'border-zinc-800 bg-zinc-900/70 text-zinc-100'
          : 'border-zinc-200 bg-zinc-50/80 text-zinc-900'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-[13px] font-semibold leading-snug">
            {card.class_name} · {card.exam_name} · {card.subject_name}
          </h4>
          <p className={`text-[11px] mt-0.5 ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
            মোট {rows.length}টি সারি
            {card.full_marks !== null && card.full_marks !== undefined
              ? ` · পূর্ণমান ${card.full_marks}`
              : ''}
          </p>
        </div>
        {savedCount !== null && (
          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 px-2 py-0.5 text-[11px] font-semibold shrink-0">
            <CheckCircle2 size={12} />
            সেভ হয়েছে ({savedCount})
          </span>
        )}
      </div>

      <div
        className={`overflow-x-auto rounded-lg border ${
          isDark ? 'border-zinc-800 bg-zinc-950/50' : 'border-zinc-200 bg-white'
        }`}
      >
        <table className="w-full text-left border-collapse text-xs min-w-[300px]">
          <thead>
            <tr
              className={`border-b text-[11px] ${
                isDark
                  ? 'border-zinc-800 text-zinc-400 bg-zinc-900/70'
                  : 'border-zinc-100 text-zinc-500 bg-zinc-50'
              }`}
            >
              <th className="py-1.5 px-2 font-medium w-12">রোল</th>
              <th className="py-1.5 px-2 font-medium">শিক্ষার্থী</th>
              <th className="py-1.5 px-2 font-medium w-20 text-right">নম্বর</th>
              <th className="py-1.5 px-1 w-7" aria-label="Remove row" />
            </tr>
          </thead>
          <tbody className={`divide-y ${isDark ? 'divide-zinc-800/80' : 'divide-zinc-100'}`}>
            {rows.map((row, idx) => {
              const needsReview = row.uncertain || !row.student_id;
              return (
                <tr
                  key={`${row.roll}-${idx}`}
                  className={
                    needsReview
                      ? isDark
                        ? 'bg-amber-500/10'
                        : 'bg-amber-50/80'
                      : undefined
                  }
                >
                  <td className="py-1.5 px-2 font-mono tabular-nums align-middle whitespace-nowrap">
                    {row.roll || '-'}
                  </td>
                  <td className="py-1.5 px-2 align-middle min-w-[130px]">
                    {row.matched && row.student_id ? (
                      <div className="flex flex-col">
                        <span className="font-medium leading-tight">{row.student_name}</span>
                        {(row.cq_marks !== null || row.mcq_marks !== null || row.uncertain) && (
                          <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[10px]">
                            {row.cq_marks !== null && (
                              <span className={isDark ? 'text-zinc-400' : 'text-zinc-500'}>
                                CQ:{row.cq_marks}
                              </span>
                            )}
                            {row.mcq_marks !== null && (
                              <span className={isDark ? 'text-zinc-400' : 'text-zinc-500'}>
                                MCQ:{row.mcq_marks}
                              </span>
                            )}
                            {row.uncertain && (
                              <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400 font-semibold">
                                <AlertTriangle size={10} />
                                যাচাই
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-1">
                        {row.ocr_name && (
                          <span className="block text-[10px] text-amber-700 dark:text-amber-400">
                            ছবিতে: {row.ocr_name} (যাচাই করুন)
                          </span>
                        )}
                        <select
                          value={row.student_id || ''}
                          disabled={saving || savedCount !== null}
                          onChange={(e) => handleStudentChange(idx, e.target.value)}
                          className={`w-full rounded-md border px-1.5 py-1 text-[11px] outline-none ${
                            isDark
                              ? 'border-zinc-700 bg-zinc-900 text-zinc-100'
                              : 'border-amber-300 bg-white text-zinc-900'
                          }`}
                        >
                          <option value="">শিক্ষার্থী নির্বাচন করুন...</option>
                          {card.available_students.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.roll ? `[${st.roll}] ` : ''}
                              {st.student_name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </td>
                  <td className="py-1.5 px-2 align-middle text-right">
                    <input
                      type="number"
                      min={0}
                      step="any"
                      disabled={saving || savedCount !== null}
                      value={Number.isFinite(row.marks_obtained) ? row.marks_obtained : ''}
                      onChange={(e) => handleMarksChange(idx, e.target.value)}
                      className={`w-16 rounded-md border px-1.5 py-1 text-right font-mono tabular-nums text-xs outline-none ${
                        needsReview
                          ? isDark
                            ? 'border-amber-500/60 bg-zinc-900 text-amber-200'
                            : 'border-amber-400 bg-white text-amber-900'
                          : isDark
                            ? 'border-zinc-700 bg-zinc-900 text-zinc-100'
                            : 'border-zinc-200 bg-white text-zinc-900'
                      }`}
                    />
                  </td>
                  <td className="py-1.5 px-1 align-middle text-center">
                    {savedCount === null && (
                      <button
                        type="button"
                        onClick={() => handleRemoveRow(idx)}
                        disabled={saving}
                        className={`p-1 rounded hover:bg-red-500/10 text-zinc-400 hover:text-red-500 transition-colors cursor-pointer`}
                        title="সারি বাদ দিন"
                        aria-label="Remove row"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="py-3 px-2 text-center text-xs text-zinc-400">
                  কোনো সারি বাকি নেই।
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {errorMsg && (
        <p className="text-[11px] text-red-600 dark:text-red-400 flex items-center gap-1">
          <AlertCircle size={12} className="shrink-0" />
          <span>{errorMsg}</span>
        </p>
      )}

      {savedCount === null && (
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving || validRowCount === 0}
          className={`w-full min-h-[38px] rounded-lg px-3 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
            saving || validRowCount === 0
              ? 'opacity-50 cursor-not-allowed bg-emerald-600 text-white'
              : 'bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer'
          }`}
        >
          {saving ? (
            <>
              <RefreshCw size={13} className="animate-spin" />
              <span>সেভ হচ্ছে...</span>
            </>
          ) : (
            <span>✅ সব নম্বর সেভ করুন ({validRowCount})</span>
          )}
        </button>
      )}
    </div>
  );
};

interface AdmissionPreviewCardProps {
  card: AdmissionPreviewCardData;
  isDark: boolean;
  instituteId?: string;
  onSuccess: (payload: { reply: string; autopilot?: AutopilotPayload }) => void;
}

const AdmissionPreviewCard: React.FC<AdmissionPreviewCardProps> = ({
  card,
  isDark,
  instituteId,
  onSuccess
}) => {
  const [rows, setRows] = useState<AdmissionPreviewRow[]>(() =>
    (card.rows || []).map((r) => ({ ...r }))
  );
  const [saving, setSaving] = useState(false);
  const [insertedCount, setInsertedCount] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const unresolvedCount = useMemo(
    () => rows.filter((r) => !r.name.trim() || !r.class_id).length,
    [rows]
  );

  const updateRow = (idx: number, patch: Partial<AdmissionPreviewRow>) => {
    setRows((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const handleRemoveRow = (idx: number) => {
    setRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleConfirm = async () => {
    if (!instituteId || saving || insertedCount !== null || rows.length === 0) return;
    if (unresolvedCount > 0) {
      setErrorMsg('সব শিক্ষার্থীর নাম এবং শ্রেণি নির্বাচন করুন।');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          instituteId,
          directAction: 'confirm_bulk_admission',
          payload: {
            students: rows.map((r) => ({
              name: r.name.trim(),
              name_en: r.name_en || undefined,
              class_id: r.class_id,
              roll: r.roll !== undefined && r.roll !== null && String(r.roll).trim() !== '' ? r.roll : undefined,
              guardian_name: r.guardian_name || undefined,
              mother_name: r.mother_name || undefined,
              guardian_phone: r.guardian_phone || undefined,
              address: r.address || undefined,
              date_of_birth: r.date_of_birth || undefined,
              blood_group: r.blood_group || undefined,
              gender: r.gender || undefined,
              admission_number: r.admission_number || r.registration_number || undefined
            }))
          }
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setErrorMsg(data?.reply || 'ভর্তি সম্পন্ন করতে সমস্যা হয়েছে।');
        return;
      }
      const count = Number(data.inserted_count ?? rows.length);
      setInsertedCount(count);
      onSuccess({
        reply: data.reply || `সফলভাবে ${count} জন শিক্ষার্থীকে ভর্তি করা হয়েছে।`,
        autopilot: data.autopilot
      });
    } catch {
      setErrorMsg('সার্ভারে সংযোগ বিচ্ছিন্ন হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={`rounded-xl border p-3 space-y-2.5 font-solaiman ${
        isDark
          ? 'border-zinc-800 bg-zinc-900/70 text-zinc-100'
          : 'border-zinc-200 bg-zinc-50/80 text-zinc-900'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-[13px] font-semibold">ভর্তি প্রিভিউ ({rows.length} জন)</h4>
          {card.remaining_quota !== null && card.remaining_quota !== undefined && (
            <p className={`text-[11px] mt-0.5 ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
              অবশিষ্ট ভর্তি কোটা: {card.remaining_quota} জন
              {card.student_limit ? ` (সীমা ${card.student_limit})` : ''}
            </p>
          )}
        </div>
        {insertedCount !== null && (
          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 px-2 py-0.5 text-[11px] font-semibold shrink-0">
            <CheckCircle2 size={12} />
            ভর্তি সম্পন্ন ({insertedCount})
          </span>
        )}
      </div>

      <div className="space-y-2 max-h-[260px] overflow-y-auto pr-0.5">
        {rows.map((row, idx) => {
          const isMissingClass = !row.class_id;
          return (
            <div
              key={`${row.name}-${idx}`}
              className={`rounded-lg border p-2 space-y-1.5 ${
                isMissingClass
                  ? isDark
                    ? 'border-amber-500/50 bg-amber-500/10'
                    : 'border-amber-300 bg-amber-50/80'
                  : isDark
                    ? 'border-zinc-800 bg-zinc-950/60'
                    : 'border-zinc-200 bg-white'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={row.name}
                  disabled={saving || insertedCount !== null}
                  placeholder="শিক্ষার্থীর নাম"
                  onChange={(e) => updateRow(idx, { name: e.target.value })}
                  className={`flex-1 min-w-0 rounded-md border px-2 py-1 text-xs font-medium outline-none ${
                    isDark
                      ? 'border-zinc-700 bg-zinc-900 text-zinc-100'
                      : 'border-zinc-200 bg-zinc-50/60 text-zinc-900 focus:bg-white'
                  }`}
                />
                {insertedCount === null && (
                  <button
                    type="button"
                    onClick={() => handleRemoveRow(idx)}
                    disabled={saving}
                    className="p-1 rounded text-zinc-400 hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer shrink-0"
                    title="তালিকা থেকে বাদ দিন"
                    aria-label="Remove student"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-12 gap-1.5">
                <select
                  value={row.class_id || ''}
                  disabled={saving || insertedCount !== null}
                  onChange={(e) => {
                    const cls = card.available_classes.find((c) => c.id === e.target.value);
                    updateRow(idx, {
                      class_id: cls ? cls.id : null,
                      class_name: cls ? cls.class_name : null,
                      class_resolved: Boolean(cls)
                    });
                  }}
                  className={`col-span-5 rounded-md border px-1.5 py-1 text-[11px] outline-none ${
                    isMissingClass
                      ? isDark
                        ? 'border-amber-500/70 bg-zinc-900 text-amber-200'
                        : 'border-amber-400 bg-white text-amber-900'
                      : isDark
                        ? 'border-zinc-700 bg-zinc-900 text-zinc-100'
                        : 'border-zinc-200 bg-white text-zinc-900'
                  }`}
                >
                  <option value="">শ্রেণি...</option>
                  {card.available_classes.map((cls) => (
                    <option key={cls.id} value={cls.id}>
                      {cls.class_name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={row.roll !== null && row.roll !== undefined ? String(row.roll) : ''}
                  disabled={saving || insertedCount !== null}
                  placeholder="রোল"
                  onChange={(e) => updateRow(idx, { roll: e.target.value })}
                  className={`col-span-2 rounded-md border px-1.5 py-1 text-[11px] font-mono tabular-nums outline-none ${
                    isDark
                      ? 'border-zinc-700 bg-zinc-900 text-zinc-100'
                      : 'border-zinc-200 bg-white text-zinc-900'
                  }`}
                />
                <input
                  type="tel"
                  value={row.guardian_phone || ''}
                  disabled={saving || insertedCount !== null}
                  placeholder="মোবাইল"
                  onChange={(e) => updateRow(idx, { guardian_phone: e.target.value })}
                  className={`col-span-5 rounded-md border px-1.5 py-1 text-[11px] font-mono outline-none ${
                    isDark
                      ? 'border-zinc-700 bg-zinc-900 text-zinc-100'
                      : 'border-zinc-200 bg-white text-zinc-900'
                  }`}
                />
              </div>
            </div>
          );
        })}
        {rows.length === 0 && (
          <p className="text-center text-xs text-zinc-400 py-2">কোনো শিক্ষার্থী বাকি নেই।</p>
        )}
      </div>

      {unresolvedCount > 0 && insertedCount === null && (
        <p className="text-[11px] text-amber-600 dark:text-amber-400 flex items-center gap-1">
          <AlertTriangle size={12} className="shrink-0" />
          <span>{unresolvedCount} জন শিক্ষার্থীর নাম বা শ্রেণি নির্বাচন বাকি আছে।</span>
        </p>
      )}

      {errorMsg && (
        <p className="text-[11px] text-red-600 dark:text-red-400 flex items-center gap-1">
          <AlertCircle size={12} className="shrink-0" />
          <span>{errorMsg}</span>
        </p>
      )}

      {insertedCount === null && (
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={saving || rows.length === 0 || unresolvedCount > 0}
          className={`w-full min-h-[38px] rounded-lg px-3 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
            saving || rows.length === 0 || unresolvedCount > 0
              ? 'opacity-50 cursor-not-allowed bg-emerald-600 text-white'
              : 'bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer'
          }`}
        >
          {saving ? (
            <>
              <RefreshCw size={13} className="animate-spin" />
              <span>ভর্তি চলছে...</span>
            </>
          ) : (
            <span>✅ সবাইকে ভর্তি করুন ({rows.length})</span>
          )}
        </button>
      )}
    </div>
  );
};

export interface MessagePayload {
  id: string;
  role: 'user' | 'ai';
  type: MessageType;
  text?: string;
  imagePreviewUrl?: string;
  uiCard?: UiCardPayload;
  steps?: Array<{ label: string; status: 'working' | 'done'; detail?: string }>;
  summary?: string;
  call?: any;
  title?: string;
  rows?: Array<[string, string]>;
  question?: string;
  options?: Array<{ id: string; label: string }>;
  message?: string;
  time: string;
}

interface AdminAiAgentDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  madrasah: Institution | null;
  profile: Profile | null;
  lang: Language;
  initialMinimized?: boolean;
  autoStartVoice?: boolean;
  onAutoStartConsumed?: () => void;
}

const EMPTY_SUGGESTIONS = [
  'আজকের ফি কালেকশন কত?',
  'নতুন শিক্ষার্থী ভর্তি করো',
  'হিসাব খুলে ফি সেটিংস দেখাও',
  'আগামীকালের নোটিশ তৈরি করো'
];

export const AdminAiAgentDrawer: React.FC<AdminAiAgentDrawerProps> = ({
  isOpen,
  onClose,
  madrasah,
  profile,
  initialMinimized = false,
  autoStartVoice = false,
  onAutoStartConsumed
}) => {
  const isDark = madrasah?.theme === 'dark';

  const parsedConfig = useMemo(() => {
    let config = madrasah?.config_json as any;
    if (typeof config === 'string') {
      try {
        config = JSON.parse(config);
      } catch {
        config = {};
      }
    }
    return config || {};
  }, [madrasah?.config_json]);

  const isPlatformAdmin = profile?.role === 'super_admin' || profile?.role === 'manager';
  const isAuthorized =
    isPlatformAdmin ||
    (profile?.role === 'madrasah_admin' && parsedConfig?.modules?.ai_voice_autopilot === true);

  const [activeTab, setActiveTab] = useState<'chat' | 'settings'>('chat');
  const [isExpanded, setIsExpanded] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);

  // Chat State
  const [messages, setMessages] = useState<MessagePayload[]>([]);
  const [inputMessage, setInputMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [lastPendingCall, setLastPendingCall] = useState<any>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [attachedImage, setAttachedImage] = useState<AttachedImageState | null>(null);
  const [isDraggingImage, setIsDraggingImage] = useState(false);

  // Continuous Live Voice State
  const [isLiveVoiceActive, setIsLiveVoiceActive] = useState(false);
  const [isMicCapturing, setIsMicCapturing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceModeType, setVoiceModeType] = useState<'handsfree' | 'manual'>('handsfree');
  const [isVoiceOverEnabled, setIsVoiceOverEnabled] = useState<boolean>(() => {
    try {
      if (typeof window === 'undefined') return true;
      return window.localStorage.getItem('deenora_ai_voiceover') !== 'false';
    } catch {
      return true;
    }
  });
  const [liveTranscript, setLiveTranscript] = useState('');
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  // Floating Mini Bubble above Minimized Pill
  const [miniBubble, setMiniBubble] = useState<{
    kind: 'reply' | 'status';
    text: string;
  } | null>(null);

  // Visual Autopilot Status
  const [autopilotRunning, setAutopilotRunning] = useState(false);
  const [autopilotLabel, setAutopilotLabel] = useState('');

  // Settings State (Super Admin & Manager only)
  const [agentStatus, setAgentStatus] = useState<{
    mode: 'byok' | 'shared';
    has_custom_key: boolean;
    masked_key: string;
    shared_usage?: {
      today_used: number;
      daily_cap: number;
      remaining: number;
    };
  }>({
    mode: 'shared',
    has_custom_key: false,
    masked_key: ''
  });

  const [inputApiKey, setInputApiKey] = useState('');
  const [showKeyText, setShowKeyText] = useState(false);
  const [keySaveLoading, setKeySaveLoading] = useState(false);
  const [confirmingKeyDelete, setConfirmingKeyDelete] = useState(false);
  const [keyFeedback, setKeyFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Refs for fresh state inside speech & timer callbacks
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachedImageRef = useRef<AttachedImageState | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const bubbleTimerRef = useRef<number | null>(null);
  const dictationPrefixRef = useRef('');
  const latestTranscriptRef = useRef('');
  const inputMessageRef = useRef('');
  const isLiveVoiceActiveRef = useRef(false);
  const voiceModeTypeRef = useRef<'handsfree' | 'manual'>('handsfree');
  const loadingRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const isVoiceOverEnabledRef = useRef(isVoiceOverEnabled);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsSafetyTimerRef = useRef<number | null>(null);
  const ttsPlaybackIdRef = useRef(0);
  const lastLocalScrollRef = useRef(0);
  const lastEscPressedRef = useRef(0);
  const isOpenRef = useRef(isOpen);
  const isMinimizedRef = useRef(isMinimized);
  const handleSendMessageRef = useRef<
    (
      msgText?: string,
      confirmedCallPayload?: any,
      opts?: { fromVoice?: boolean; imageOverride?: AttachedImageState | null }
    ) => Promise<void>
  >(async () => {});

  useEffect(() => {
    attachedImageRef.current = attachedImage;
  }, [attachedImage]);

  useEffect(() => {
    inputMessageRef.current = inputMessage;
  }, [inputMessage]);

  useEffect(() => {
    voiceModeTypeRef.current = voiceModeType;
  }, [voiceModeType]);

  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  useEffect(() => {
    isVoiceOverEnabledRef.current = isVoiceOverEnabled;
  }, [isVoiceOverEnabled]);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    isMinimizedRef.current = isMinimized;
  }, [isMinimized]);

  // Keep madrasah_admin locked to chat tab
  useEffect(() => {
    if (!isPlatformAdmin && activeTab !== 'chat') {
      setActiveTab('chat');
    }
  }, [isPlatformAdmin, activeTab]);

  // Helper to show a timed floating mini bubble above the minimized pill
  const showMiniBubble = useCallback((kind: 'reply' | 'status', text: string, durationMs = 7000) => {
    const cleaned = text.trim();
    if (!cleaned) return;
    if (bubbleTimerRef.current !== null) {
      window.clearTimeout(bubbleTimerRef.current);
      bubbleTimerRef.current = null;
    }
    setMiniBubble({ kind, text: cleaned });
    bubbleTimerRef.current = window.setTimeout(() => {
      setMiniBubble(null);
      bubbleTimerRef.current = null;
    }, durationMs);
  }, []);

  const clearMiniBubble = useCallback(() => {
    if (bubbleTimerRef.current !== null) {
      window.clearTimeout(bubbleTimerRef.current);
      bubbleTimerRef.current = null;
    }
    setMiniBubble(null);
  }, []);

  // Helper to clear speech timers
  const clearVoiceTimers = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  // Stop any active or in-flight Cloud Bengali TTS playback immediately
  const stopCloudAudio = useCallback(() => {
    ttsPlaybackIdRef.current += 1;
    isSpeakingRef.current = false;
    setIsSpeaking(false);

    if (ttsSafetyTimerRef.current !== null) {
      window.clearTimeout(ttsSafetyTimerRef.current);
      ttsSafetyTimerRef.current = null;
    }
    if (ttsAbortRef.current) {
      try {
        ttsAbortRef.current.abort();
      } catch {
        // Ignore abort errors
      }
      ttsAbortRef.current = null;
    }
    if (audioRef.current) {
      try {
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {
        // Ignore audio pause errors
      }
    }
    if (audioUrlRef.current) {
      try {
        URL.revokeObjectURL(audioUrlRef.current);
      } catch {
        // Ignore revoke errors
      }
      audioUrlRef.current = null;
    }
  }, []);

  // Stop the underlying SpeechRecognition instance without turning off isLiveVoiceActive
  const pauseRecognitionOnly = useCallback(() => {
    clearVoiceTimers();
    setIsMicCapturing(false);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onstart = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors if already ended
      }
      recognitionRef.current = null;
    }
  }, [clearVoiceTimers]);

  // Completely deactivate Live Voice Mode
  const deactivateLiveVoice = useCallback(
    (options?: { playChime?: boolean; noticeText?: string; keepInput?: boolean }) => {
      const wasActive = isLiveVoiceActiveRef.current;
      isLiveVoiceActiveRef.current = false;
      setIsLiveVoiceActive(false);
      pauseRecognitionOnly();
      stopCloudAudio();
      latestTranscriptRef.current = '';
      setLiveTranscript('');

      if (!options?.keepInput) {
        setInputMessage('');
      }

      if (options?.playChime && wasActive) {
        playUiTone('off');
      }
      if (options?.noticeText) {
        setVoiceNotice(options.noticeText);
        if (isMinimizedRef.current) {
          showMiniBubble('status', options.noticeText, 4500);
        }
      }
    },
    [stopCloudAudio, pauseRecognitionOnly, showMiniBubble]
  );

  // Spawn / restart browser SpeechRecognition while isLiveVoiceActive is ON
  const spawnRecognition = useCallback(() => {
    if (
      !isLiveVoiceActiveRef.current ||
      loadingRef.current ||
      isSpeakingRef.current ||
      !isOpenRef.current
    ) {
      return;
    }

    const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionCtor) {
      deactivateLiveVoice({
        noticeText: 'এই ব্রাউজারে ভয়েস সমর্থিত নয়। Chrome বা Edge ব্যবহার করুন অথবা টাইপ করুন।',
        keepInput: true
      });
      return;
    }

    pauseRecognitionOnly();

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = 'bn-BD';
      recognition.continuous = true;
      recognition.interimResults = true;

      dictationPrefixRef.current =
        voiceModeTypeRef.current === 'manual' ? inputMessageRef.current.trimEnd() : '';
      latestTranscriptRef.current = '';

      recognition.onstart = () => {
        if (!isLiveVoiceActiveRef.current) {
          try {
            recognition.stop();
          } catch {
            // ignore
          }
          return;
        }
        setIsMicCapturing(true);
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        if (!isLiveVoiceActiveRef.current || loadingRef.current || isSpeakingRef.current) {
          return;
        }

        let sessionFinal = '';
        let sessionInterim = '';
        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result[0]?.transcript || '';
          if (result.isFinal) {
            sessionFinal += `${text} `;
          } else {
            sessionInterim += text;
          }
        }

        const spokenText = `${sessionFinal}${sessionInterim}`.replace(/\s+/g, ' ').trim();
        if (!spokenText) return;

        // Instant Voice Stop Phrase Detection — stops voice mode cleanly without calling API
        if (isStopVoicePhrase(spokenText)) {
          deactivateLiveVoice({
            playChime: true,
            noticeText: 'ভয়েস মোড বন্ধ করা হয়েছে',
            keepInput: false
          });
          return;
        }

        // Instant Zero-Latency Local Scroll Command (1ms, zero API call)
        const localScrollDir = detectLocalScrollCommand(spokenText);
        if (localScrollDir) {
          const now = Date.now();
          if (now - lastLocalScrollRef.current > 850) {
            lastLocalScrollRef.current = now;
            executeLocalScroll(localScrollDir);
            playUiTone('done');
            const scrollLabel = localScrollDir === 'down' ? 'নিচে স্ক্রল করা হয়েছে' : 'উপরে স্ক্রল করা হয়েছে';
            if (isMinimizedRef.current) {
              showMiniBubble('status', scrollLabel, 2400);
            }
            // Restart recognition buffer cleanly so the scroll phrase doesn't re-trigger
            latestTranscriptRef.current = '';
            setLiveTranscript('');
            setInputMessage('');
            pauseRecognitionOnly();
            restartTimerRef.current = window.setTimeout(() => {
              restartTimerRef.current = null;
              if (isLiveVoiceActiveRef.current && !loadingRef.current && !isSpeakingRef.current && isOpenRef.current) {
                spawnRecognition();
              }
            }, 220);
          }
          return;
        }

        latestTranscriptRef.current = spokenText;
        setLiveTranscript(spokenText);

        if (voiceModeTypeRef.current === 'manual') {
          const prefix = dictationPrefixRef.current;
          setInputMessage(prefix ? `${prefix} ${spokenText}` : spokenText);
        } else {
          setInputMessage(spokenText);
        }

        // Snappy Hands-Free Auto-Send: 750ms after finalized phrase, 1100ms while interim-only
        if (voiceModeTypeRef.current === 'handsfree') {
          if (silenceTimerRef.current !== null) {
            window.clearTimeout(silenceTimerRef.current);
          }
          const lastIdx = event.results.length - 1;
          const isFinalUtterance =
            (lastIdx >= 0 && Boolean(event.results[lastIdx]?.isFinal)) ||
            (sessionFinal.trim().length > 0 && sessionInterim.trim().length === 0);
          const pauseDelayMs = isFinalUtterance ? 750 : 1100;

          silenceTimerRef.current = window.setTimeout(() => {
            silenceTimerRef.current = null;
            if (!isLiveVoiceActiveRef.current || loadingRef.current || isSpeakingRef.current) {
              return;
            }
            const promptToSend = latestTranscriptRef.current.trim();
            if (!promptToSend) return;

            if (isStopVoicePhrase(promptToSend)) {
              deactivateLiveVoice({
                playChime: true,
                noticeText: 'ভয়েস মোড বন্ধ করা হয়েছে',
                keepInput: false
              });
              return;
            }

            pauseRecognitionOnly();
            latestTranscriptRef.current = '';
            setLiveTranscript('');
            setInputMessage('');
            playUiTone('send');
            void handleSendMessageRef.current(promptToSend, undefined, { fromVoice: true });
          }, pauseDelayMs);
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          deactivateLiveVoice({
            playChime: true,
            noticeText: 'মাইক্রোফোন পারমিশন দেওয়া হয়নি। ব্রাউজারের অ্যাড্রেস বার থেকে Microphone Allow করুন।',
            keepInput: true
          });
          return;
        }
        if (event.error === 'audio-capture') {
          deactivateLiveVoice({
            playChime: true,
            noticeText: 'কোনো মাইক্রোফোন পাওয়া যায়নি। ডিভাইসের মাইক্রোফোন চেক করুন।',
            keepInput: true
          });
          return;
        }
        // For no-speech / aborted / network: allow onend to cleanly restart if live voice is still active
      };

      recognition.onend = () => {
        recognitionRef.current = null;
        setIsMicCapturing(false);

        // If browser ended recognition prematurely during silence, cleanly auto-restart
        if (
          isLiveVoiceActiveRef.current &&
          !loadingRef.current &&
          !isSpeakingRef.current &&
          isOpenRef.current
        ) {
          if (restartTimerRef.current !== null) {
            window.clearTimeout(restartTimerRef.current);
          }
          restartTimerRef.current = window.setTimeout(() => {
            restartTimerRef.current = null;
            spawnRecognition();
          }, 260);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setIsMicCapturing(false);
      if (isLiveVoiceActiveRef.current && isOpenRef.current) {
        restartTimerRef.current = window.setTimeout(() => {
          restartTimerRef.current = null;
          spawnRecognition();
        }, 500);
      }
    }
  }, [deactivateLiveVoice, pauseRecognitionOnly]);

  // Toggle Continuous Live Voice ON / OFF (immediately stops any Cloud TTS playback)
  const toggleLiveVoice = useCallback(() => {
    stopCloudAudio();

    if (isLiveVoiceActiveRef.current) {
      deactivateLiveVoice({
        playChime: true,
        noticeText: 'ভয়েস মোড বন্ধ করা হয়েছে',
        keepInput: voiceModeTypeRef.current === 'manual'
      });
      return;
    }

    const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionCtor) {
      const msg = 'এই ব্রাউজারে ভয়েস সমর্থিত নয়। Chrome বা Edge ব্যবহার করুন অথবা টাইপ করুন।';
      setVoiceNotice(msg);
      if (isMinimizedRef.current) showMiniBubble('status', msg, 4500);
      return;
    }

    setVoiceNotice(null);
    isLiveVoiceActiveRef.current = true;
    setIsLiveVoiceActive(true);
    playUiTone('on');
    spawnRecognition();
  }, [deactivateLiveVoice, showMiniBubble, spawnRecognition, stopCloudAudio]);

  // Native Bengali Cloud TTS playback via /api/agent/tts (pauses mic while speaking to prevent echo)
  const playCloudBengaliTts = useCallback(
    async (rawText: string, onComplete: () => void) => {
      if (!isVoiceOverEnabledRef.current || typeof window === 'undefined') {
        onComplete();
        return;
      }

      const cleanText = stripMarkdownForSpeech(rawText);
      if (!cleanText) {
        onComplete();
        return;
      }

      stopCloudAudio();
      pauseRecognitionOnly();

      const myPlaybackId = ++ttsPlaybackIdRef.current;
      isSpeakingRef.current = true;
      setIsSpeaking(true);

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (ttsSafetyTimerRef.current !== null) {
          window.clearTimeout(ttsSafetyTimerRef.current);
          ttsSafetyTimerRef.current = null;
        }
        if (ttsPlaybackIdRef.current === myPlaybackId) {
          isSpeakingRef.current = false;
          setIsSpeaking(false);
          if (audioUrlRef.current) {
            try {
              URL.revokeObjectURL(audioUrlRef.current);
            } catch {
              // ignore
            }
            audioUrlRef.current = null;
          }
          onComplete();
        }
      };

      try {
        const controller = new AbortController();
        ttsAbortRef.current = controller;

        const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
        const res = await fetch('/api/agent/tts', {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            text: cleanText,
            instituteId: madrasah?.id || profile?.institution_id
          })
        });

        if (ttsPlaybackIdRef.current !== myPlaybackId) {
          return;
        }

        if (!res.ok) {
          finish();
          return;
        }

        const blob = await res.blob();
        if (ttsPlaybackIdRef.current !== myPlaybackId || !blob || blob.size === 0) {
          finish();
          return;
        }

        const objectUrl = URL.createObjectURL(blob);
        audioUrlRef.current = objectUrl;

        if (!audioRef.current) {
          audioRef.current = new Audio();
        }
        const audio = audioRef.current;
        audio.onended = finish;
        audio.onerror = finish;
        audio.src = objectUrl;
        audio.playbackRate = 1.07;

        // Safety fallback timer in case browser suspends playback without firing onended
        ttsSafetyTimerRef.current = window.setTimeout(
          finish,
          Math.min(24000, Math.max(6000, cleanText.length * 120))
        );

        await audio.play();
      } catch {
        finish();
      }
    },
    [madrasah?.id, pauseRecognitionOnly, profile?.institution_id, stopCloudAudio]
  );

  // Resume listening cleanly after AI reply or autopilot completes
  const resumeListeningIfActive = useCallback(
    (delayMs = 350) => {
      if (!isLiveVoiceActiveRef.current || loadingRef.current || isSpeakingRef.current || !isOpenRef.current) {
        return;
      }
      if (restartTimerRef.current !== null) {
        window.clearTimeout(restartTimerRef.current);
      }
      restartTimerRef.current = window.setTimeout(() => {
        restartTimerRef.current = null;
        if (
          isLiveVoiceActiveRef.current &&
          !loadingRef.current &&
          !isSpeakingRef.current &&
          !recognitionRef.current &&
          isOpenRef.current
        ) {
          spawnRecognition();
        }
      }, delayMs);
    },
    [spawnRecognition]
  );

  // Handle opening options from floating button (e.g. direct voice launch)
  useEffect(() => {
    if (isOpen) {
      isOpenRef.current = true;
      if (initialMinimized) {
        isMinimizedRef.current = true;
        setIsMinimized(true);
      }
      if (autoStartVoice) {
        if (!isLiveVoiceActiveRef.current) {
          setVoiceNotice(null);
          isLiveVoiceActiveRef.current = true;
          setIsLiveVoiceActive(true);
          playUiTone('on');
          spawnRecognition();
        }
        onAutoStartConsumed?.();
      }
    } else {
      isOpenRef.current = false;
      isMinimizedRef.current = false;
      deactivateLiveVoice({ playChime: false, keepInput: false });
      clearMiniBubble();
      setIsMinimized(false);
    }
  }, [
    autoStartVoice,
    clearMiniBubble,
    deactivateLiveVoice,
    initialMinimized,
    isOpen,
    onAutoStartConsumed,
    spawnRecognition
  ]);

  // Listen to VisualAutopilotOverlay status and keep live voice alive after autopilot ends
  useEffect(() => {
    const handleAutopilotStatus = (event: Event) => {
      const customEvent = event as CustomEvent<{ active?: boolean; label?: string }>;
      const active = Boolean(customEvent.detail?.active);
      setAutopilotRunning(active);
      setAutopilotLabel(customEvent.detail?.label || '');
      if (!active && isLiveVoiceActiveRef.current && !loadingRef.current && !isSpeakingRef.current) {
        resumeListeningIfActive(300);
      }
    };
    window.addEventListener('deenora:autopilot-status', handleAutopilotStatus);
    return () => {
      window.removeEventListener('deenora:autopilot-status', handleAutopilotStatus);
    };
  }, [resumeListeningIfActive]);

  // Freefall Double-Esc Emergency Stop: press Esc twice within 1 second to stop Autopilot, Audio, and Live Mic
  useEffect(() => {
    if (!isOpen) return;
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const now = Date.now();
      if (now - lastEscPressedRef.current <= 1000) {
        lastEscPressedRef.current = 0;
        window.dispatchEvent(new CustomEvent('deenora:stop-autopilot'));
        stopCloudAudio();
        deactivateLiveVoice({
          playChime: true,
          noticeText: 'জরুরি স্টপ: অটোপাইলট, অডিও ও মাইক বন্ধ করা হয়েছে',
          keepInput: true
        });
      } else {
        lastEscPressedRef.current = now;
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [deactivateLiveVoice, isOpen, stopCloudAudio]);

  // Auto-resize composer textarea (1 to ~5 lines, max 132px)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [inputMessage, isOpen, isMinimized, activeTab]);

  // Unmount cleanup
  useEffect(() => {
    return () => {
      isLiveVoiceActiveRef.current = false;
      pauseRecognitionOnly();
      stopCloudAudio();
      if (bubbleTimerRef.current !== null) {
        window.clearTimeout(bubbleTimerRef.current);
      }
    };
  }, [stopCloudAudio, pauseRecognitionOnly]);

  const fetchAgentStatus = useCallback(async () => {
    if (!madrasah?.id || !isAuthorized) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/agent/settings/status?instituteId=${madrasah.id}`, { headers });
      if (res.ok) {
        const data = await res.json();
        setAgentStatus(data);
      }
    } catch (e) {
      console.error('Failed to fetch agent settings status:', e);
    }
  }, [madrasah?.id, isAuthorized]);

  useEffect(() => {
    if (isOpen && madrasah?.id && isAuthorized) {
      fetchAgentStatus();
    }
  }, [isOpen, madrasah?.id, isAuthorized, fetchAgentStatus]);

  useEffect(() => {
    if (!isMinimized && activeTab === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, loading, isMinimized, activeTab]);

  const handleCloseAll = useCallback(() => {
    deactivateLiveVoice({ playChime: isLiveVoiceActiveRef.current, keepInput: false });
    clearMiniBubble();
    setIsMinimized(false);
    onClose();
  }, [clearMiniBubble, deactivateLiveVoice, onClose]);

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleToggleSpeaker = () => {
    setIsVoiceOverEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('deenora_ai_voiceover', String(next));
      } catch {
        // Ignore storage quota errors
      }
      if (!next) {
        stopCloudAudio();
        resumeListeningIfActive(200);
      }
      return next;
    });
  };

  const notifyDataMutated = useCallback(() => {
    const targetInstId = madrasah?.id || profile?.institution_id;
    void Promise.allSettled([
      requestManager.invalidatePattern('stats:'),
      requestManager.invalidatePattern('fetch:'),
      requestManager.invalidatePattern('fetch_all:'),
      requestManager.invalidatePattern('structures:'),
      requestManager.invalidatePattern('structures_full:'),
      requestManager.invalidatePattern('dashboard_'),
      requestManager.invalidatePattern('ledger'),
      requestManager.invalidatePattern('transactions'),
      ...(targetInstId
        ? [
            CacheService.clearCache('students', targetInstId),
            CacheService.clearCache('fees', targetInstId),
            CacheService.clearCache('stats', targetInstId)
          ]
        : [])
    ]).finally(() => {
      window.dispatchEvent(
        new CustomEvent('deenora:data-mutated', {
          detail: { instituteId: targetInstId }
        })
      );
    });
  }, [madrasah?.id, profile?.institution_id]);

  const handleAttachImageFile = useCallback(async (file: File | null | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setVoiceNotice('শুধু ছবির ফাইল (JPG, PNG, WebP) আপলোড করা যাবে।');
      return;
    }
    try {
      const compressed = await compressImageFile(file);
      attachedImageRef.current = compressed;
      setAttachedImage(compressed);
      setVoiceNotice(null);
      requestAnimationFrame(() => textareaRef.current?.focus());
    } catch (err: any) {
      setVoiceNotice(err?.message || 'ছবি প্রসেস করতে সমস্যা হয়েছে।');
    }
  }, []);

  const handleDirectCardSuccess = useCallback(
    (payload: { reply: string; autopilot?: AutopilotPayload }) => {
      notifyDataMutated();
      const timeNow = new Date().toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit' });
      setMessages((prev) => [
        ...prev,
        {
          id: `saved-${Date.now()}`,
          role: 'ai',
          type: 'text',
          text: payload.reply,
          time: timeNow
        }
      ]);
      if (payload.autopilot && payload.autopilot.target_view) {
        window.dispatchEvent(
          new CustomEvent('deenora:run-autopilot', { detail: payload.autopilot })
        );
      }
      if (isVoiceOverEnabledRef.current) {
        void playCloudBengaliTts(payload.reply, () => {
          resumeListeningIfActive(220);
        });
      } else {
        playUiTone('done');
        resumeListeningIfActive(220);
      }
    },
    [notifyDataMutated, playCloudBengaliTts, resumeListeningIfActive]
  );

  const handleSendMessage = useCallback(
    async (
      msgText?: string,
      confirmedCallPayload?: any,
      opts?: { fromVoice?: boolean; imageOverride?: AttachedImageState | null }
    ) => {
      // Pause recognition during API call (do NOT deactivate continuous live voice)
      pauseRecognitionOnly();
      stopCloudAudio();

      const imageToSend =
        opts?.imageOverride !== undefined
          ? opts.imageOverride
          : !confirmedCallPayload && msgText === undefined
            ? attachedImageRef.current
            : null;
      const rawTextToSend = (msgText !== undefined ? msgText : inputMessageRef.current).trim();
      const textToSend = rawTextToSend || (imageToSend ? DEFAULT_IMAGE_PROMPT : '');

      if (!textToSend && !confirmedCallPayload && !imageToSend) {
        resumeListeningIfActive(250);
        return;
      }

      // Guard against stop phrases sent manually/from voice
      if (opts?.fromVoice && isStopVoicePhrase(textToSend)) {
        deactivateLiveVoice({
          playChime: true,
          noticeText: 'ভয়েস মোড বন্ধ করা হয়েছে',
          keepInput: false
        });
        return;
      }

      // Zero-latency local scroll command even if submitted manually or after pause
      const localScrollDir = !confirmedCallPayload ? detectLocalScrollCommand(textToSend) : null;
      if (localScrollDir) {
        executeLocalScroll(localScrollDir);
        if (msgText === undefined) setInputMessage('');
        latestTranscriptRef.current = '';
        setLiveTranscript('');
        playUiTone('done');
        if (isMinimizedRef.current) {
          showMiniBubble(
            'status',
            localScrollDir === 'down' ? 'নিচে স্ক্রল করা হয়েছে' : 'উপরে স্ক্রল করা হয়েছে',
            2400
          );
        }
        resumeListeningIfActive(200);
        return;
      }

      const timeNow = new Date().toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit' });

      if (textToSend || imageToSend) {
        const userMsg: MessagePayload = {
          id: `u-${Date.now()}`,
          role: 'user',
          type: 'text',
          text: rawTextToSend || (imageToSend ? DEFAULT_IMAGE_PROMPT : ''),
          ...(imageToSend ? { imagePreviewUrl: imageToSend.previewUrl } : {}),
          time: timeNow
        };
        setMessages((prev) => [...prev, userMsg]);
        if (msgText === undefined) {
          setInputMessage('');
        }
        if (imageToSend && opts?.imageOverride === undefined) {
          attachedImageRef.current = null;
          setAttachedImage(null);
        }
        latestTranscriptRef.current = '';
        setLiveTranscript('');
      }

      loadingRef.current = true;
      setLoading(true);
      let replyTextForFeedback = '';

      try {
        const historyPayload = messages
          .map((m) => ({
            role:
              (m.role as string) === 'ai' ||
              (m.role as string) === 'assistant' ||
              (m.role as string) === 'model'
                ? 'model'
                : 'user',
            text: (m.text || m.summary || m.message || '').trim()
          }))
          .filter((m) => m.text.length > 0)
          .slice(-10);

        const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
        const res = await fetch('/api/agent/chat', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            instituteId: madrasah?.id || profile?.institution_id,
            adminName: profile?.full_name || madrasah?.name || 'Admin',
            message: textToSend,
            history: historyPayload,
            confirmedCall: confirmedCallPayload || null,
            voiceMode: Boolean(opts?.fromVoice || isLiveVoiceActiveRef.current),
            ...(imageToSend
              ? {
                  image: {
                    mimeType: imageToSend.mimeType,
                    data: imageToSend.base64
                  }
                }
              : {})
          })
        });

        const rawText = await res.text();
        let data: any = null;
        try {
          data = rawText ? JSON.parse(rawText) : {};
        } catch {
          const gatewayMsg =
            res.status === 502 || res.status === 503 || res.status === 504
              ? 'AI সার্ভার থেকে উত্তর আসতে দেরি হচ্ছে। অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।'
              : 'সার্ভার থেকে সঠিক উত্তর পাওয়া যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।';
          replyTextForFeedback = gatewayMsg;
          const parseErrMsg: MessagePayload = {
            id: `err-${Date.now()}`,
            role: 'ai',
            type: 'error',
            message: gatewayMsg,
            time: timeNow
          };
          setMessages((prev) => [...prev, parseErrMsg]);
          return;
        }

        if (res.status === 429 || data.error === 'QUOTA_EXCEEDED') {
          setQuotaExceeded(true);
          const quotaText = isPlatformAdmin
            ? 'আজকের ফ্রি লিমিট শেষ হয়েছে। সেটিংসে নিজস্ব API Key যুক্ত করে সীমাহীন ব্যবহার করতে পারবেন।'
            : 'আজকের দৈনিক AI ব্যবহারের সীমা শেষ হয়েছে। আগামীকাল আবার চেষ্টা করুন।';
          replyTextForFeedback = quotaText;
          const quotaMsg: MessagePayload = {
            id: `q-${Date.now()}`,
            role: 'ai',
            type: 'quota_exceeded',
            message: quotaText,
            time: timeNow
          };
          setMessages((prev) => [...prev, quotaMsg]);
          return;
        }

        let aiMsg: MessagePayload;

        if (data.confirmation_required) {
          setLastPendingCall(data.confirmation_call);
          replyTextForFeedback = data.reply || 'নিশ্চিতকরণ প্রয়োজন।';
          aiMsg = {
            id: `c-${Date.now()}`,
            role: 'ai',
            type: 'confirmation',
            summary: data.reply,
            call: data.confirmation_call,
            time: timeNow
          };
        } else if (data.type === 'tool_timeline') {
          replyTextForFeedback = 'কাজের অগ্রগতি আপডেট হয়েছে।';
          aiMsg = {
            id: `t-${Date.now()}`,
            role: 'ai',
            type: 'tool_timeline',
            steps: data.steps || [],
            time: timeNow
          };
        } else if (data.type === 'result') {
          replyTextForFeedback = data.text || data.title || 'কাজটি সম্পন্ন হয়েছে।';
          aiMsg = {
            id: `r-${Date.now()}`,
            role: 'ai',
            type: 'result',
            title: data.title || 'কাজটি সম্পন্ন হয়েছে',
            rows: data.rows || [],
            text: data.text || '',
            time: timeNow
          };
        } else if (data.type === 'clarification') {
          replyTextForFeedback = data.question || '';
          aiMsg = {
            id: `cl-${Date.now()}`,
            role: 'ai',
            type: 'clarification',
            question: data.question || '',
            options: data.options || [],
            time: timeNow
          };
        } else if (data.type === 'error' || data.error) {
          replyTextForFeedback = data.message || data.error || 'একটি সমস্যা দেখা দিয়েছে।';
          aiMsg = {
            id: `e-${Date.now()}`,
            role: 'ai',
            type: 'error',
            message: replyTextForFeedback,
            time: timeNow
          };
        } else if (data.ui_card && (data.ui_card.card_type === 'marks_preview' || data.ui_card.card_type === 'admission_preview')) {
          replyTextForFeedback =
            data.reply ||
            (data.ui_card.card_type === 'marks_preview'
              ? 'খাতা থেকে নম্বরগুলো রিড করা হয়েছে। নিচে মিলিয়ে সেভ করুন।'
              : 'শিক্ষার্থীদের ভর্তির তথ্য প্রস্তুত করা হয়েছে। নিচে যাচাই করে ভর্তি নিশ্চিত করুন।');
          aiMsg = {
            id: `card-${Date.now()}`,
            role: 'ai',
            type: 'ui_card',
            text: replyTextForFeedback,
            uiCard: data.ui_card,
            time: timeNow
          };
        } else {
          replyTextForFeedback = data.reply || data.text || 'কাজটি সম্পন্ন হয়েছে।';
          aiMsg = {
            id: `m-${Date.now()}`,
            role: 'ai',
            type: 'text',
            text: replyTextForFeedback,
            time: timeNow
          };
        }

        setMessages((prev) => [...prev, aiMsg]);

        // Clear local caches & notify the app to refresh UI live immediately when AI mutates DB records
        if (data.data_changed === true || Number(data.executed_tools || 0) > 0) {
          notifyDataMutated();
        }

        // Trigger Visual Autopilot & automatically minimize into the Smart Voice Pill Bar
        if (data.autopilot && data.autopilot.target_view) {
          const autopilotPayload: AutopilotPayload = data.autopilot;
          isMinimizedRef.current = true;
          setIsMinimized(true);
          window.dispatchEvent(
            new CustomEvent('deenora:run-autopilot', { detail: autopilotPayload })
          );
        }

        if (agentStatus.mode === 'shared') {
          fetchAgentStatus();
        }
      } catch (err) {
        console.error('Agent chat error:', err);
        replyTextForFeedback = 'সংযোগে সমস্যা হয়েছে। ইন্টারনেট সংযোগ চেক করে আবার চেষ্টা করুন।';
        const errMsg: MessagePayload = {
          id: `err-${Date.now()}`,
          role: 'ai',
          type: 'error',
          message: replyTextForFeedback,
          time: timeNow
        };
        setMessages((prev) => [...prev, errMsg]);
      } finally {
        loadingRef.current = false;
        setLoading(false);

        if (replyTextForFeedback) {
          if (isMinimizedRef.current) {
            showMiniBubble('reply', replyTextForFeedback, 7000);
          }

          if (isVoiceOverEnabledRef.current) {
            void playCloudBengaliTts(replyTextForFeedback, () => {
              resumeListeningIfActive(220);
            });
          } else {
            if (isLiveVoiceActiveRef.current || opts?.fromVoice) {
              playUiTone('done');
            }
            resumeListeningIfActive(320);
          }
        } else {
          resumeListeningIfActive(320);
        }
      }
    },
    [
      agentStatus.mode,
      deactivateLiveVoice,
      fetchAgentStatus,
      isPlatformAdmin,
      madrasah?.id,
      madrasah?.name,
      messages,
      notifyDataMutated,
      pauseRecognitionOnly,
      playCloudBengaliTts,
      profile?.full_name,
      profile?.institution_id,
      resumeListeningIfActive,
      showMiniBubble,
      stopCloudAudio
    ]
  );

  useEffect(() => {
    handleSendMessageRef.current = handleSendMessage;
  }, [handleSendMessage]);

  const handleConfirmAction = () => {
    if (!lastPendingCall) return;
    const lastUserText = messages.filter((m) => m.role === 'user').slice(-1)[0]?.text || '';
    void handleSendMessage(lastUserText, lastPendingCall);
    setLastPendingCall(null);
  };

  const handleCancelAction = () => {
    setLastPendingCall(null);
    const cancelMsg: MessagePayload = {
      id: `cancel-${Date.now()}`,
      role: 'ai',
      type: 'text',
      text: 'কাজটি বাতিল করা হয়েছে।',
      time: new Date().toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit' })
    };
    setMessages((prev) => [...prev, cancelMsg]);
  };

  const handleSaveApiKey = async () => {
    if (!isPlatformAdmin || !inputApiKey.trim() || !madrasah?.id) return;

    setKeySaveLoading(true);
    setKeyFeedback(null);

    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/agent/settings/key', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          instituteId: madrasah.id,
          apiKey: inputApiKey.trim()
        })
      });

      const data = await res.json();

      if (res.ok && data.success) {
        setKeyFeedback({ type: 'success', msg: 'API Key সফলভাবে যাচাই ও সংরক্ষণ হয়েছে।' });
        setInputApiKey('');
        setQuotaExceeded(false);
        fetchAgentStatus();
      } else {
        setKeyFeedback({ type: 'error', msg: data.error || 'API Key সঠিক নয় বা মেয়াদ উত্তীর্ণ।' });
      }
    } catch {
      setKeyFeedback({ type: 'error', msg: 'সার্ভারে সংযোগ বিচ্ছিন্ন হয়েছে।' });
    } finally {
      setKeySaveLoading(false);
    }
  };

  const handleDeleteApiKey = async () => {
    if (!isPlatformAdmin || !madrasah?.id) return;

    setKeySaveLoading(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/agent/settings/key?instituteId=${madrasah.id}`, {
        method: 'DELETE',
        headers
      });
      if (res.ok) {
        setConfirmingKeyDelete(false);
        setKeyFeedback({ type: 'success', msg: 'API Key মুছে ফেলা হয়েছে এবং শেয়ার্ড মোড সক্রিয় হয়েছে।' });
        fetchAgentStatus();
      }
    } catch (e) {
      console.error('Delete key error:', e);
    } finally {
      setKeySaveLoading(false);
    }
  };

  const handleNewChat = () => {
    setMessages([]);
    setLastPendingCall(null);
    setVoiceNotice(null);
    attachedImageRef.current = null;
    setAttachedImage(null);
    clearMiniBubble();
    setActiveTab('chat');
  };

  const handleSelectSuggestion = (suggestion: string) => {
    setInputMessage(suggestion);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if ((inputMessage.trim() || attachedImage) && !loading) {
        void handleSendMessage();
      }
    }
  };

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgItem = items.find((item) => item.type.startsWith('image/'));
    if (imgItem) {
      const file = imgItem.getAsFile();
      if (file) {
        e.preventDefault();
        void handleAttachImageFile(file);
      }
    }
  };

  if (!isAuthorized || !isOpen) return null;

  // ========================================================
  // VIEW 1: SMART MINIMIZED FLOATING VOICE PILL BAR
  // ========================================================
  if (isMinimized) {
    const activeBubbleText = liveTranscript.trim()
      ? liveTranscript.trim()
      : miniBubble?.text || '';
    const isShowingLiveSpeech = Boolean(liveTranscript.trim());

    const pillStatusText = loading
      ? 'কাজ করছে...'
      : isSpeaking
        ? 'বলছে...'
        : autopilotRunning && autopilotLabel
          ? autopilotLabel
          : isLiveVoiceActive
            ? 'শুনছি — বলুন...'
            : 'Deenora AI';

    return (
      <div
        data-deenora-agent-ui="true"
        className="fixed bottom-20 sm:bottom-5 left-1/2 -translate-x-1/2 z-[110] max-w-[92vw] flex flex-col items-center gap-2 animate-in fade-in slide-in-from-bottom-3 duration-150"
      >
        {/* Floating Mini Bubble Above Pill (Live Spoken Words OR Latest Reply for 7s) */}
        {activeBubbleText && (
          <div
            className={`max-w-[88vw] sm:max-w-sm rounded-2xl border shadow-xl px-3.5 py-2.5 text-xs sm:text-[13px] font-solaiman flex items-start gap-2.5 transition-all ${
              isDark
                ? 'bg-zinc-900 text-zinc-100 border-zinc-800 shadow-black/50'
                : 'bg-white text-zinc-900 border-zinc-200 shadow-black/10'
            }`}
          >
            <button
              type="button"
              onClick={() => setIsMinimized(false)}
              className="flex-1 min-w-0 text-left leading-relaxed cursor-pointer"
              title="চ্যাট খুলুন"
            >
              {isShowingLiveSpeech && (
                <span className="inline-block mr-1.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  আপনি:
                </span>
              )}
              <span className="line-clamp-3 break-words">{activeBubbleText}</span>
            </button>
            {!isShowingLiveSpeech && (
              <button
                type="button"
                onClick={clearMiniBubble}
                className={`p-1 rounded-full shrink-0 transition-colors cursor-pointer ${
                  isDark
                    ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                    : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'
                }`}
                aria-label="Dismiss bubble"
              >
                <X size={13} />
              </button>
            )}
          </div>
        )}

        {/* Compact Antigravity / ChatGPT Floating Voice Pill Bar */}
        <div
          className="bg-zinc-900/95 dark:bg-zinc-900 text-white border border-zinc-700/80 rounded-full px-2.5 py-2 shadow-2xl backdrop-blur-md flex items-center gap-2"
          role="region"
          aria-label="Deenora AI Voice Bar"
        >
          {/* a) Direct Mic ON/OFF Button */}
          <button
            type="button"
            onClick={toggleLiveVoice}
            className={`relative min-h-[36px] min-w-[36px] w-9 h-9 rounded-full flex items-center justify-center transition-all cursor-pointer shrink-0 active:scale-95 ${
              isLiveVoiceActive
                ? isMicCapturing
                  ? 'bg-emerald-500 text-white shadow-[0_0_0_4px_rgba(16,185,129,0.28)]'
                  : 'bg-red-500 text-white shadow-[0_0_0_4px_rgba(239,68,68,0.25)]'
                : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
            }`}
            title={isLiveVoiceActive ? 'ভয়েস বন্ধ করুন' : 'ভয়েস চালু করুন'}
            aria-label={isLiveVoiceActive ? 'Turn voice off' : 'Turn voice on'}
            aria-pressed={isLiveVoiceActive}
          >
            {isLiveVoiceActive && (
              <span
                className={`absolute inset-0 rounded-full animate-ping opacity-35 pointer-events-none ${
                  isMicCapturing ? 'bg-emerald-400' : 'bg-red-400'
                }`}
              />
            )}
            {isLiveVoiceActive ? <Mic size={16} className="relative z-10" /> : <MicOff size={15} />}
          </button>

          {/* b) Center Tappable Status / Title Area (expands Popup Modal) */}
          <button
            type="button"
            onClick={() => setIsMinimized(false)}
            className="min-h-[36px] px-1.5 flex items-center gap-2 min-w-0 cursor-pointer text-left"
            title="চ্যাট পপআপ খুলুন"
          >
            {isLiveVoiceActive && !loading ? (
              <span className="inline-flex items-end gap-0.5 h-3.5 shrink-0" aria-hidden="true">
                <span className="w-0.5 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span
                  className="w-0.5 h-3.5 rounded-full bg-emerald-300 animate-pulse"
                  style={{ animationDelay: '120ms' }}
                />
                <span
                  className="w-0.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"
                  style={{ animationDelay: '240ms' }}
                />
              </span>
            ) : loading ? (
              <RefreshCw size={14} className="text-zinc-300 animate-spin shrink-0" />
            ) : (
              <Sparkles size={14} className="text-zinc-300 shrink-0" />
            )}

            <span className="text-xs sm:text-[13px] font-medium font-solaiman truncate max-w-[34vw] sm:max-w-[200px] whitespace-nowrap">
              {pillStatusText}
            </span>
          </button>

          {/* c) Native Bengali Cloud Voice-Over Toggle (Default ON) */}
          <button
            type="button"
            onClick={handleToggleSpeaker}
            className={`min-h-[36px] min-w-[36px] w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              isVoiceOverEnabled
                ? 'bg-zinc-100 text-zinc-900 hover:bg-white'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
            }`}
            title={isVoiceOverEnabled ? 'ভয়েস রিপ্লাই মিউট করুন' : 'ভয়েস রিপ্লাই চালু করুন'}
            aria-label={isVoiceOverEnabled ? 'Mute spoken replies' : 'Unmute spoken replies'}
            aria-pressed={isVoiceOverEnabled}
          >
            {isVoiceOverEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
          </button>

          {/* d) Expand to Popup Modal */}
          <button
            type="button"
            onClick={() => setIsMinimized(false)}
            className="min-h-[36px] min-w-[36px] w-9 h-9 rounded-full flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
            title="পপআপ বড় করুন"
            aria-label="Expand Deenora AI"
          >
            <Maximize2 size={14} />
          </button>

          {/* e) Close (turns off Mic too) */}
          <button
            type="button"
            onClick={handleCloseAll}
            className="min-h-[36px] min-w-[36px] w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
            title="বন্ধ করুন"
            aria-label="Close Deenora AI"
          >
            <X size={15} />
          </button>
        </div>
      </div>
    );
  }

  // ========================================================
  // VIEW 2: MINIMAL FLOATING POPUP MODAL (MOBILE + DESKTOP)
  // ========================================================
  const canSend = (inputMessage.trim().length > 0 || Boolean(attachedImage)) && !loading;

  return (
    <div
      data-deenora-agent-ui="true"
      className="fixed inset-0 z-[100] animate-in fade-in duration-150"
    >
      {/* Subtle Backdrop — clicking outside minimizes so active live voice continues uninterrupted */}
      <div
        className="fixed inset-0 bg-black/15 transition-opacity cursor-pointer"
        onClick={() => setIsMinimized(true)}
      />

      {/* Responsive Floating Popup Modal */}
      <section
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
            if (!isDraggingImage) setIsDraggingImage(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) {
            setIsDraggingImage(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingImage(false);
          const dropped = Array.from(e.dataTransfer?.files || []).find((f) =>
            f.type.startsWith('image/')
          );
          if (dropped) {
            void handleAttachImageFile(dropped);
          }
        }}
        className={`fixed z-10 flex flex-col overflow-hidden border shadow-2xl transition-all duration-200 ease-out inset-x-2 bottom-2 top-auto h-[78dvh] max-h-[82dvh] rounded-3xl ${
          isExpanded
            ? 'sm:inset-0 sm:m-auto sm:w-[680px] sm:max-w-[92vw] sm:h-[78vh] sm:max-h-[84vh]'
            : 'sm:inset-auto sm:bottom-6 sm:right-6 sm:w-[430px] sm:max-w-[92vw] sm:h-[580px] sm:max-h-[82vh]'
        } ${
          isDark
            ? 'bg-[#111113] text-zinc-100 border-zinc-800 shadow-black/60'
            : 'bg-white text-zinc-900 border-zinc-200/90 shadow-black/15'
        }`}
        role="dialog"
        aria-modal="false"
        aria-label="Deenora AI Assistant"
      >
        {isDraggingImage && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-emerald-600/15 backdrop-blur-[2px] border-2 border-dashed border-emerald-500 rounded-3xl pointer-events-none font-solaiman">
            <ImagePlus size={28} className="text-emerald-600 dark:text-emerald-400 mb-2" />
            <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">
              ছবিটি এখানে ছেড়ে দিন
            </p>
          </div>
        )}
        {/* Minimal Popup Header */}
        <header
          className={`h-14 px-3.5 sm:px-4 border-b flex items-center justify-between gap-2 shrink-0 ${
            isDark ? 'border-zinc-800/80' : 'border-zinc-100'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                isDark ? 'bg-zinc-100 text-zinc-900' : 'bg-zinc-900 text-white'
              }`}
            >
              <Sparkles size={14} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold tracking-tight truncate">Deenora AI</h2>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {/* Native Bengali Cloud Voice-Over Toggle (Default ON) */}
            <button
              type="button"
              onClick={handleToggleSpeaker}
              className={`min-h-[36px] min-w-[36px] w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                isVoiceOverEnabled
                  ? isDark
                    ? 'bg-zinc-100 text-zinc-900'
                    : 'bg-zinc-900 text-white'
                  : isDark
                    ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                    : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
              }`}
              title={isVoiceOverEnabled ? 'ভয়েস রিপ্লাই বন্ধ করুন' : 'ভয়েস রিপ্লাই চালু করুন'}
              aria-label={isVoiceOverEnabled ? 'Mute spoken replies' : 'Unmute spoken replies'}
              aria-pressed={isVoiceOverEnabled}
            >
              {isVoiceOverEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>

            {/* New Chat */}
            <button
              type="button"
              onClick={handleNewChat}
              className={`min-h-[36px] min-w-[36px] w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                isDark
                  ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
              }`}
              title="নতুন চ্যাট"
              aria-label="New chat"
            >
              <Plus size={16} />
            </button>

            {/* Minimize to Smart Voice Pill Bar */}
            <button
              type="button"
              onClick={() => setIsMinimized(true)}
              className={`min-h-[36px] min-w-[36px] w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                isDark
                  ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
              }`}
              title="মিনিমাইজ করুন"
              aria-label="Minimize to floating pill"
            >
              <Minus size={16} />
            </button>

            {/* Expand / Restore Centered Modal (Desktop) */}
            <button
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
              className={`hidden sm:flex min-h-[36px] min-w-[36px] w-9 h-9 rounded-xl items-center justify-center transition-colors cursor-pointer ${
                isDark
                  ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
              }`}
              title={isExpanded ? 'স্বাভাবিক সাইজ' : 'বড় করুন'}
              aria-label={isExpanded ? 'Restore popup size' : 'Expand popup'}
            >
              {isExpanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>

            {/* Settings (Super Admin & Manager ONLY) */}
            {isPlatformAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab((prev) => (prev === 'settings' ? 'chat' : 'settings'))}
                className={`min-h-[36px] min-w-[36px] w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                  activeTab === 'settings'
                    ? isDark
                      ? 'bg-zinc-100 text-zinc-900'
                      : 'bg-zinc-900 text-white'
                    : isDark
                      ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                      : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
                }`}
                title="API Key সেটিংস"
                aria-label="AI settings"
              >
                <Settings2 size={15} />
              </button>
            )}

            {/* Close Completely */}
            <button
              type="button"
              onClick={handleCloseAll}
              className={`min-h-[36px] min-w-[36px] w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                isDark
                  ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
              }`}
              title="বন্ধ করুন"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {/* Quota Notice */}
        {quotaExceeded && activeTab === 'chat' && (
          <div
            className={`px-4 py-2 border-b text-xs font-solaiman flex items-center justify-between gap-2 shrink-0 ${
              isDark
                ? 'bg-zinc-900 border-zinc-800 text-amber-300'
                : 'bg-amber-50/70 border-zinc-100 text-amber-800'
            }`}
          >
            <span>আজকের ফ্রি ব্যবহারের সীমা শেষ হয়েছে।</span>
          </div>
        )}

        {/* ========================================================
            TAB 1: CHAT
            ======================================================== */}
        {activeTab === 'chat' && (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* Message Stream */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-5">
              {/* Clean Empty State */}
              {messages.length === 0 && (
                <div className="min-h-full flex flex-col items-center justify-center py-6 px-2 text-center">
                  <div
                    className={`w-10 h-10 rounded-2xl flex items-center justify-center mb-3.5 ${
                      isDark ? 'bg-zinc-800/80 text-zinc-200' : 'bg-zinc-100 text-zinc-800'
                    }`}
                  >
                    <Sparkles size={18} />
                  </div>
                  <h3 className="text-base sm:text-lg font-semibold font-solaiman tracking-tight">
                    কীভাবে সাহায্য করতে পারি?
                  </h3>
                  <p
                    className={`text-xs font-solaiman mt-1 ${
                      isDark ? 'text-zinc-400' : 'text-zinc-500'
                    }`}
                  >
                    লিখুন, বাংলায় বলুন অথবা নম্বরশিট/ভর্তির ছবি আপলোড বা পেস্ট করুন
                  </p>

                  <div className="mt-5 grid grid-cols-1 gap-2 w-full max-w-sm">
                    {EMPTY_SUGGESTIONS.map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => handleSelectSuggestion(item)}
                        className={`min-h-[38px] rounded-xl border px-3.5 py-2 text-[13px] font-solaiman text-left transition-colors cursor-pointer ${
                          isDark
                            ? 'border-zinc-800 hover:bg-zinc-800/60 text-zinc-300'
                            : 'border-zinc-200/80 hover:bg-zinc-50 text-zinc-700'
                        }`}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Messages */}
              {messages.map((m) => {
                if (m.role === 'user') {
                  return (
                    <div key={m.id} className="flex justify-end">
                      <div
                        className={`max-w-[84%] rounded-2xl px-3.5 py-2.5 text-[14px] leading-relaxed font-solaiman whitespace-pre-wrap space-y-2 ${
                          isDark ? 'bg-zinc-800 text-zinc-100' : 'bg-zinc-100 text-zinc-900'
                        }`}
                      >
                        {m.imagePreviewUrl && (
                          <img
                            src={m.imagePreviewUrl}
                            alt="Uploaded"
                            className="max-h-48 w-auto rounded-xl object-cover border border-black/10 dark:border-white/10"
                          />
                        )}
                        {m.text && <div>{m.text}</div>}
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={m.id} className="flex items-start gap-2.5">
                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 border ${
                        isDark
                          ? 'bg-zinc-900 border-zinc-700 text-zinc-200'
                          : 'bg-zinc-50 border-zinc-200 text-zinc-800'
                      }`}
                    >
                      <Sparkles size={12} />
                    </div>

                    <div className="flex-1 min-w-0">
                      {/* 1. Editorial Text Response */}
                      {m.type === 'text' && (
                        <div className="group">
                          <div
                            className={`text-[14px] leading-7 font-solaiman whitespace-pre-wrap break-words ${
                              isDark ? 'text-zinc-200' : 'text-zinc-800'
                            }`}
                          >
                            {m.text}
                          </div>
                          {m.text && (
                            <div className="mt-1 flex items-center">
                              <button
                                type="button"
                                onClick={() => handleCopy(m.id, m.text!)}
                                className={`inline-flex items-center gap-1 text-[11px] font-solaiman px-1.5 py-0.5 rounded-md transition-colors cursor-pointer ${
                                  isDark
                                    ? 'text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800/80'
                                    : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'
                                }`}
                                title="কপি করুন"
                              >
                                {copiedId === m.id ? <Check size={12} /> : <Copy size={12} />}
                                <span>{copiedId === m.id ? 'কপি হয়েছে' : 'কপি'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* 2. Tool Timeline Card */}
                      {m.type === 'tool_timeline' && (
                        <div
                          className={`rounded-xl border p-3.5 space-y-2 font-solaiman ${
                            isDark
                              ? 'border-zinc-800 bg-zinc-900/60 text-zinc-200'
                              : 'border-zinc-200 bg-zinc-50/70 text-zinc-800'
                          }`}
                        >
                          <p className={`text-xs font-semibold ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
                            কাজের অগ্রগতি
                          </p>
                          <div className="space-y-1.5">
                            {(m.steps || []).map((st, i) => (
                              <div key={i} className="flex items-start gap-2 text-xs">
                                <CheckCircle2
                                  size={14}
                                  className={`shrink-0 mt-0.5 ${
                                    st.status === 'done'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-zinc-400 animate-pulse'
                                  }`}
                                />
                                <div className="min-w-0">
                                  <p className="font-medium">{st.label}</p>
                                  {st.detail && (
                                    <p className={`text-[11px] mt-0.5 ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                                      {st.detail}
                                    </p>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 3. Confirmation Card */}
                      {m.type === 'confirmation' && (
                        <div
                          className={`rounded-xl border p-3.5 space-y-3 font-solaiman ${
                            isDark
                              ? 'border-zinc-800 bg-zinc-900/60 text-zinc-100'
                              : 'border-zinc-200 bg-zinc-50/70 text-zinc-900'
                          }`}
                        >
                          <div className={`flex items-center gap-1.5 text-xs font-semibold ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
                            <AlertCircle size={14} />
                            <span>নিশ্চিতকরণ প্রয়োজন</span>
                          </div>
                          <p className="text-[13.5px] leading-relaxed whitespace-pre-wrap">
                            {m.summary}
                          </p>
                          <div className="flex items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              onClick={handleConfirmAction}
                              disabled={loading}
                              className={`min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 ${
                                isDark
                                  ? 'bg-zinc-100 text-zinc-900 hover:bg-white'
                                  : 'bg-zinc-900 text-white hover:bg-zinc-800'
                              }`}
                            >
                              নিশ্চিত করুন
                            </button>
                            <button
                              type="button"
                              onClick={handleCancelAction}
                              disabled={loading}
                              className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                                isDark
                                  ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                                  : 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70'
                              }`}
                            >
                              বাতিল
                            </button>
                          </div>
                        </div>
                      )}

                      {/* 4. Result Card */}
                      {m.type === 'result' && (
                        <div
                          className={`rounded-xl border p-3.5 space-y-2.5 font-solaiman ${
                            isDark
                              ? 'border-zinc-800 bg-zinc-900/60 text-zinc-100'
                              : 'border-zinc-200 bg-zinc-50/70 text-zinc-900'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <h4 className="text-[13.5px] font-semibold">{m.title}</h4>
                          </div>
                          {m.rows && m.rows.length > 0 && (
                            <div
                              className={`divide-y text-xs ${
                                isDark ? 'divide-zinc-800' : 'divide-zinc-200/80'
                              }`}
                            >
                              {m.rows.map(([k, v], i) => (
                                <div key={i} className="flex justify-between gap-4 py-1.5">
                                  <span className={isDark ? 'text-zinc-400' : 'text-zinc-500'}>{k}</span>
                                  <span className="font-medium font-mono tabular-nums text-right">{v}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          {m.text && (
                            <p className={`text-xs leading-relaxed ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
                              {m.text}
                            </p>
                          )}
                        </div>
                      )}

                      {/* 5. Clarification Card */}
                      {m.type === 'clarification' && (
                        <div
                          className={`rounded-xl border p-3.5 space-y-3 font-solaiman ${
                            isDark
                              ? 'border-zinc-800 bg-zinc-900/60 text-zinc-100'
                              : 'border-zinc-200 bg-zinc-50/70 text-zinc-900'
                          }`}
                        >
                          <p className="text-[13.5px] font-medium leading-relaxed">{m.question}</p>
                          <div className="flex flex-wrap gap-1.5">
                            {(m.options || []).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => void handleSendMessage(opt.label)}
                                className={`min-h-[36px] rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                                  isDark
                                    ? 'border-zinc-700 bg-zinc-800/80 hover:bg-zinc-100 hover:text-zinc-900 text-zinc-200'
                                    : 'border-zinc-300 bg-white hover:bg-zinc-900 hover:text-white text-zinc-800'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 6. Error / Quota Card */}
                      {(m.type === 'error' || m.type === 'quota_exceeded') && (
                        <div
                          className={`rounded-xl border p-3.5 space-y-2.5 font-solaiman ${
                            isDark
                              ? 'border-zinc-800 bg-zinc-900/60 text-zinc-200'
                              : 'border-zinc-200 bg-zinc-50/70 text-zinc-800'
                          }`}
                        >
                          <div className="flex items-start gap-2 text-xs leading-relaxed">
                            <AlertCircle size={14} className="text-red-500 shrink-0 mt-0.5" />
                            <span>{m.message}</span>
                          </div>
                          {m.type === 'error' && (
                            <button
                              type="button"
                              onClick={() => {
                                const lastUserText = messages.filter((msg) => msg.role === 'user').slice(-1)[0]?.text;
                                if (lastUserText) void handleSendMessage(lastUserText);
                              }}
                              className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                                isDark
                                  ? 'bg-zinc-100 text-zinc-900 hover:bg-white'
                                  : 'bg-zinc-900 text-white hover:bg-zinc-800'
                              }`}
                            >
                              <RotateCcw size={12} />
                              <span>আবার চেষ্টা করুন</span>
                            </button>
                          )}
                        </div>
                      )}

                      {/* 7. Interactive Multimodal Preview Cards (Marksheet OCR & Bulk Admission) */}
                      {m.type === 'ui_card' && m.uiCard && (
                        <div className="space-y-2">
                          {m.text && (
                            <p
                              className={`text-[13.5px] leading-relaxed font-solaiman ${
                                isDark ? 'text-zinc-200' : 'text-zinc-800'
                              }`}
                            >
                              {m.text}
                            </p>
                          )}
                          {m.uiCard.card_type === 'marks_preview' && (
                            <MarksPreviewCard
                              card={m.uiCard}
                              isDark={isDark}
                              instituteId={madrasah?.id || profile?.institution_id}
                              onSuccess={handleDirectCardSuccess}
                            />
                          )}
                          {m.uiCard.card_type === 'admission_preview' && (
                            <AdmissionPreviewCard
                              card={m.uiCard}
                              isDark={isDark}
                              instituteId={madrasah?.id || profile?.institution_id}
                              onSuccess={handleDirectCardSuccess}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Minimal Inline Thinking Dots */}
              {loading && (
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border ${
                      isDark
                        ? 'bg-zinc-900 border-zinc-700 text-zinc-200'
                        : 'bg-zinc-50 border-zinc-200 text-zinc-800'
                    }`}
                  >
                    <Sparkles size={12} />
                  </div>
                  <div className="flex items-center gap-1.5 py-1.5" aria-label="AI thinking">
                    <span className={`w-1.5 h-1.5 rounded-full animate-pulse ${isDark ? 'bg-zinc-400' : 'bg-zinc-500'}`} />
                    <span
                      className={`w-1.5 h-1.5 rounded-full animate-pulse ${isDark ? 'bg-zinc-400' : 'bg-zinc-500'}`}
                      style={{ animationDelay: '150ms' }}
                    />
                    <span
                      className={`w-1.5 h-1.5 rounded-full animate-pulse ${isDark ? 'bg-zinc-400' : 'bg-zinc-500'}`}
                      style={{ animationDelay: '300ms' }}
                    />
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Unified Antigravity / ChatGPT Composer with Hands-Free / Manual Mode */}
            <div className="p-3 sm:p-3.5 shrink-0">
              {voiceNotice && (
                <div
                  className={`mb-2 px-3 py-2 rounded-xl border text-xs font-solaiman flex items-center justify-between gap-2 ${
                    isDark
                      ? 'bg-zinc-900 border-zinc-800 text-zinc-300'
                      : 'bg-zinc-50 border-zinc-200 text-zinc-700'
                  }`}
                >
                  <span>{voiceNotice}</span>
                  <button
                    type="button"
                    onClick={() => setVoiceNotice(null)}
                    className="p-1 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                    aria-label="Dismiss notice"
                  >
                    <X size={13} />
                  </button>
                </div>
              )}

              <div
                className={`rounded-2xl border px-3.5 pt-2.5 pb-2 shadow-2xs transition-all ${
                  isLiveVoiceActive
                    ? isDark
                      ? 'border-emerald-500/50 bg-zinc-900'
                      : 'border-emerald-500/60 bg-white'
                    : isDark
                      ? 'border-zinc-800 bg-zinc-900 focus-within:border-zinc-600'
                      : 'border-zinc-200 bg-zinc-50/80 focus-within:border-zinc-400 focus-within:bg-white'
                }`}
              >
                {attachedImage && (
                  <div className="mb-2 flex items-center gap-2">
                    <div className="relative inline-block">
                      <img
                        src={attachedImage.previewUrl}
                        alt={attachedImage.name}
                        className="w-14 h-14 rounded-xl object-cover border border-zinc-300 dark:border-zinc-700"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          attachedImageRef.current = null;
                          setAttachedImage(null);
                        }}
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 flex items-center justify-center shadow-sm hover:scale-105 transition-transform cursor-pointer"
                        title="ছবি সরান"
                        aria-label="Remove attached image"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  </div>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    void handleAttachImageFile(file);
                    e.target.value = '';
                  }}
                />

                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={inputMessage}
                  onChange={(e) => {
                    if (silenceTimerRef.current !== null) {
                      window.clearTimeout(silenceTimerRef.current);
                      silenceTimerRef.current = null;
                    }
                    setInputMessage(e.target.value);
                  }}
                  onKeyDown={handleComposerKeyDown}
                  onPaste={handleComposerPaste}
                  placeholder={
                    isLiveVoiceActive
                      ? voiceModeType === 'handsfree'
                        ? 'শুনছি — কথা বলুন (থামাতে "কাজ শেষ" বলুন)...'
                        : 'শুনছি — বলা শেষে সেন্ড চাপুন...'
                      : attachedImage
                        ? 'ছবি সম্পর্কে লিখুন বা সরাসরি সেন্ড চাপুন...'
                        : 'নির্দেশ লিখুন, বলুন বা ছবি পেস্ট করুন...'
                  }
                  disabled={loading}
                  className={`w-full max-h-[132px] bg-transparent outline-none resize-none text-[14px] leading-6 font-solaiman ${
                    isDark
                      ? 'text-zinc-100 placeholder:text-zinc-500'
                      : 'text-zinc-900 placeholder:text-zinc-400'
                  }`}
                />

                <div className="flex items-center justify-between gap-2 pt-2">
                  {/* Left: Segmented Hands-Free / Manual Toggle + Live Voice Status */}
                  <div className="min-w-0 flex items-center gap-2 flex-1 overflow-hidden">
                    <div
                      className={`inline-flex items-center p-0.5 rounded-lg border shrink-0 ${
                        isDark ? 'bg-zinc-950/70 border-zinc-800' : 'bg-zinc-100 border-zinc-200/80'
                      }`}
                      role="group"
                      aria-label="Voice send mode"
                    >
                      <button
                        type="button"
                        onClick={() => setVoiceModeType('handsfree')}
                        className={`px-2 py-1 rounded-md text-[11px] font-medium font-solaiman transition-colors cursor-pointer whitespace-nowrap ${
                          voiceModeType === 'handsfree'
                            ? isDark
                              ? 'bg-zinc-800 text-zinc-100 shadow-xs'
                              : 'bg-white text-zinc-900 shadow-xs'
                            : isDark
                              ? 'text-zinc-400 hover:text-zinc-200'
                              : 'text-zinc-500 hover:text-zinc-800'
                        }`}
                      >
                        হ্যান্ডস-ফ্রি
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (silenceTimerRef.current !== null) {
                            window.clearTimeout(silenceTimerRef.current);
                            silenceTimerRef.current = null;
                          }
                          setVoiceModeType('manual');
                        }}
                        className={`px-2 py-1 rounded-md text-[11px] font-medium font-solaiman transition-colors cursor-pointer whitespace-nowrap ${
                          voiceModeType === 'manual'
                            ? isDark
                              ? 'bg-zinc-800 text-zinc-100 shadow-xs'
                              : 'bg-white text-zinc-900 shadow-xs'
                            : isDark
                              ? 'text-zinc-400 hover:text-zinc-200'
                              : 'text-zinc-500 hover:text-zinc-800'
                        }`}
                      >
                        ম্যানুয়াল
                      </button>
                    </div>

                    {(isLiveVoiceActive || isSpeaking) && (
                      <span className="text-[11px] font-solaiman text-emerald-600 dark:text-emerald-400 truncate">
                        {loading ? 'কাজ করছে...' : isSpeaking ? 'বলছে...' : 'লাইভ শুনছি'}
                      </span>
                    )}
                  </div>

                  {/* Right: Image Upload + Live Mic Toggle + Send Button */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={loading}
                      className={`min-h-[36px] min-w-[36px] w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 ${
                        attachedImage
                          ? 'bg-emerald-600/15 text-emerald-600 dark:text-emerald-400'
                          : isDark
                            ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                            : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70'
                      }`}
                      title="ছবি বা ক্যামেরা থেকে আপলোড করুন (Ctrl+V পেস্টও চলবে)"
                      aria-label="Upload or capture image"
                    >
                      <ImagePlus size={16} />
                    </button>

                    <button
                      type="button"
                      onClick={toggleLiveVoice}
                      disabled={loading}
                      className={`relative min-h-[36px] min-w-[36px] w-9 h-9 rounded-full flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 active:scale-95 ${
                        isLiveVoiceActive
                          ? 'bg-emerald-600 text-white shadow-[0_0_0_3px_rgba(16,185,129,0.22)] hover:bg-emerald-500'
                          : isDark
                            ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                            : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70'
                      }`}
                      title={isLiveVoiceActive ? 'ভয়েস বন্ধ করুন' : 'লাইভ ভয়েস চালু করুন'}
                      aria-label={isLiveVoiceActive ? 'Stop live voice' : 'Start live voice'}
                      aria-pressed={isLiveVoiceActive}
                    >
                      {isLiveVoiceActive && (
                        <span className="absolute inset-0 rounded-full bg-emerald-400 animate-ping opacity-30 pointer-events-none" />
                      )}
                      <Mic size={16} className="relative z-10" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleSendMessage()}
                      disabled={!canSend}
                      className={`min-h-[36px] min-w-[36px] w-9 h-9 rounded-full flex items-center justify-center transition-all shrink-0 ${
                        canSend
                          ? isDark
                            ? 'bg-zinc-100 text-zinc-900 hover:bg-white cursor-pointer active:scale-95'
                            : 'bg-zinc-900 text-white hover:bg-zinc-800 cursor-pointer active:scale-95'
                          : isDark
                            ? 'bg-zinc-800 text-zinc-600 cursor-not-allowed'
                            : 'bg-zinc-200 text-zinc-400 cursor-not-allowed'
                      }`}
                      title="সেন্ড করুন"
                      aria-label="Send message"
                    >
                      <ArrowUp size={16} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================
            TAB 2: SETTINGS (BYOK & Quota — Super Admin & Manager ONLY)
            ======================================================== */}
        {activeTab === 'settings' && isPlatformAdmin && (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 font-solaiman">
            <div>
              <h3 className="text-sm font-semibold">AI API Key সেটিংস</h3>
              <p className={`text-xs mt-1 leading-relaxed ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                নিজস্ব Gemini API Key যুক্ত করলে দৈনিক সীমা ছাড়াই ব্যবহার করা যাবে, অথবা ডিফল্ট শেয়ার্ড কোটা চালু থাকবে।
              </p>
            </div>

            {/* Mode & Quota Status */}
            <div
              className={`rounded-xl border p-4 space-y-3 ${
                isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-zinc-200 bg-zinc-50/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className={isDark ? 'text-zinc-400' : 'text-zinc-500'}>বর্তমান মোড</span>
                <span className="font-semibold">
                  {agentStatus.mode === 'byok' ? 'নিজস্ব Key (আনলিমিটেড)' : 'শেয়ার্ড মোড (দৈনিক ৫০)'}
                </span>
              </div>

              {agentStatus.has_custom_key ? (
                <div
                  className={`pt-3 border-t flex items-center justify-between gap-2 ${
                    isDark ? 'border-zinc-800' : 'border-zinc-200'
                  }`}
                >
                  <div>
                    <p className={`text-[11px] ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>সংরক্ষিত Key</p>
                    <code className="text-xs font-mono font-semibold">{agentStatus.masked_key}</code>
                  </div>
                  {confirmingKeyDelete ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleDeleteApiKey}
                        disabled={keySaveLoading}
                        className="min-h-[36px] px-3 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        নিশ্চিত মুছুন
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingKeyDelete(false)}
                        className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                          isDark ? 'bg-zinc-800 text-zinc-300' : 'bg-zinc-200 text-zinc-700'
                        }`}
                      >
                        বাতিল
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmingKeyDelete(true)}
                      disabled={keySaveLoading}
                      className="min-h-[36px] min-w-[36px] p-2 rounded-lg text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer flex items-center justify-center"
                      title="Key মুছুন"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              ) : (
                <div className={`pt-3 border-t space-y-1.5 ${isDark ? 'border-zinc-800' : 'border-zinc-200'}`}>
                  <div className="flex justify-between text-xs">
                    <span className={isDark ? 'text-zinc-400' : 'text-zinc-500'}>আজকের ব্যবহার</span>
                    <span className="font-mono tabular-nums font-medium">
                      {agentStatus.shared_usage?.today_used || 0} / {agentStatus.shared_usage?.daily_cap || 50}
                    </span>
                  </div>
                  <div className={`w-full h-1.5 rounded-full overflow-hidden ${isDark ? 'bg-zinc-800' : 'bg-zinc-200'}`}>
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isDark ? 'bg-zinc-200' : 'bg-zinc-900'
                      }`}
                      style={{
                        width: `${Math.min(100, ((agentStatus.shared_usage?.today_used || 0) / (agentStatus.shared_usage?.daily_cap || 50)) * 100)}%`
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Custom Key Form */}
            <div
              className={`rounded-xl border p-4 space-y-3 ${
                isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-zinc-200 bg-zinc-50/70'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Key size={14} />
                <span>{agentStatus.has_custom_key ? 'API Key পরিবর্তন করুন' : 'নিজস্ব Gemini API Key যুক্ত করুন'}</span>
              </div>

              <div className="relative">
                <input
                  type={showKeyText ? 'text' : 'password'}
                  value={inputApiKey}
                  onChange={(e) => setInputApiKey(e.target.value)}
                  placeholder="AIzaSy..."
                  disabled={keySaveLoading}
                  className={`w-full px-3 py-2 pr-9 rounded-lg text-xs font-mono border outline-none transition-colors ${
                    isDark
                      ? 'bg-[#111113] border-zinc-700 focus:border-zinc-500 text-zinc-100 placeholder:text-zinc-600'
                      : 'bg-white border-zinc-300 focus:border-zinc-500 text-zinc-900 placeholder:text-zinc-400'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowKeyText((prev) => !prev)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer p-1.5"
                  aria-label="Toggle API key visibility"
                >
                  {showKeyText ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>

              {keyFeedback && (
                <div className="flex items-center gap-2 text-xs">
                  {keyFeedback.type === 'success' ? (
                    <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <AlertCircle size={14} className="text-red-500 shrink-0" />
                  )}
                  <span>{keyFeedback.msg}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleSaveApiKey}
                disabled={keySaveLoading || !inputApiKey.trim()}
                className={`min-h-[38px] w-full py-2 px-3.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 ${
                  isDark
                    ? 'bg-zinc-100 text-zinc-900 hover:bg-white'
                    : 'bg-zinc-900 text-white hover:bg-zinc-800'
                }`}
              >
                {keySaveLoading ? <RefreshCw size={13} className="animate-spin" /> : <Check size={13} />}
                <span>যাচাই ও সংরক্ষণ করুন</span>
              </button>
            </div>

            {/* Brief Guide */}
            <div
              className={`rounded-xl border p-4 space-y-2 text-xs leading-relaxed ${
                isDark ? 'border-zinc-800 text-zinc-400' : 'border-zinc-200 text-zinc-600'
              }`}
            >
              <p className={`font-semibold ${isDark ? 'text-zinc-200' : 'text-zinc-800'}`}>
                API Key সংগ্রহের নির্দেশিকা
              </p>
              <ol className="list-decimal pl-4 space-y-1">
                <li>
                  <a
                    href="https://aistudio.google.com"
                    target="_blank"
                    rel="noreferrer"
                    className={`underline inline-flex items-center gap-1 font-medium ${
                      isDark ? 'text-zinc-200' : 'text-zinc-900'
                    }`}
                  >
                    <span>aistudio.google.com</span>
                    <ExternalLink size={11} />
                  </a>{' '}
                  থেকে লগইন করুন।
                </li>
                <li>Get API Key মেনু থেকে নতুন Key তৈরি করে কপি করুন।</li>
                <li>উপরের বক্সে পেস্ট করে যাচাই ও সংরক্ষণ করুন।</li>
              </ol>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};

export default AdminAiAgentDrawer;
