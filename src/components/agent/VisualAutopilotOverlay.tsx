import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles, Square, CheckCircle2 } from 'lucide-react';

export interface AutopilotStep {
  target_view: string;
  action_label: string;
  prefill_hints?: Record<string, string | number>;
}

export interface AutopilotPayload {
  target_view: string;
  action_label: string;
  prefill_hints?: Record<string, string | number>;
  steps?: AutopilotStep[];
}

interface HighlightBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

const SENSITIVE_FIELD_REGEX =
  /password|passwd|secret|token|api[\s_-]?key|pin|otp|auth|credential|cvv|card/i;

const VIEW_NAV_KEYWORDS: Record<string, string[]> = {
  home: ['হোম', 'ড্যাশবোর্ড', 'home', 'dashboard'],
  students: ['শিক্ষার্থী', 'ছাত্র', 'students', 'শ্রেণি', 'classes'],
  'student-form': ['ভর্তি', 'নতুন ছাত্র', 'add student', 'student'],
  classes: ['শ্রেণি', 'ক্লাস', 'classes', 'জামাত'],
  attendance: ['হাজিরা', 'উপস্থিতি', 'attendance'],
  accounting: ['হিসাব', 'অ্যাকাউন্টিং', 'ফি', 'accounting', 'fees'],
  fees: ['ফি', 'হিসাব', 'অ্যাকাউন্টিং', 'fees', 'accounting'],
  exams: ['পরীক্ষা', 'ফলাফল', 'রেজাল্ট', 'exams', 'results'],
  results: ['ফলাফল', 'রেজাল্ট', 'পরীক্ষা', 'results', 'exams'],
  'final-results': ['বার্ষিক', 'ফাইনাল', 'final'],
  notices: ['নোটিশ', 'মেসেজ', 'বার্তা', 'notices', 'messages'],
  'wallet-sms': ['এসএমএস', 'sms', 'ওয়ালেট'],
  'voice-broadcast': ['ভয়েস', 'ব্রডকাস্ট', 'voice'],
  'hifz-tracker': ['হিফজ', 'hifz'],
  settings: ['সেটিংস', 'প্রোফাইল', 'অ্যাকাউন্ট', 'settings', 'account']
};

const HINT_FIELD_KEYWORDS: Record<string, string[]> = {
  class_name: ['শ্রেণি', 'ক্লাস', 'জামাত', 'class'],
  student_name: ['শিক্ষার্থী', 'ছাত্রের নাম', 'নাম', 'student', 'name'],
  guardian_name: ['অভিভাবক', 'পিতার নাম', 'guardian', 'father'],
  guardian_phone: ['ফোন', 'মোবাইল', 'phone', 'mobile'],
  roll: ['রোল', 'roll'],
  fee_name: ['ফি', 'খাত', 'শিরোনাম', 'বিবরণ', 'title', 'fee', 'head', 'name'],
  amount: ['টাকা', 'পরিমাণ', 'amount', 'fee', 'tk'],
  start_month: ['শুরুর মাস', 'মাস', 'month', 'start'],
  end_month: ['শেষ মাস', 'মাস', 'end'],
  exam_name: ['পরীক্ষা', 'exam', 'title', 'নাম'],
  subject: ['বিষয়', 'সাবজেক্ট', 'subject'],
  date: ['তারিখ', 'date'],
  search_query: ['খুঁজুন', 'সার্চ', 'search', 'filter'],
  title: ['শিরোনাম', 'টাইটেল', 'title', 'subject'],
  body: ['বিবরণ', 'বার্তা', 'বিস্তারিত', 'message', 'body', 'description']
};

const isElementVisible = (el: HTMLElement): boolean => {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = window.getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
};

const getFieldDescriptorText = (el: HTMLElement): string => {
  const input = el as HTMLInputElement;
  const parts: string[] = [
    input.name || '',
    input.id || '',
    input.placeholder || '',
    el.getAttribute('aria-label') || '',
    el.getAttribute('data-field') || '',
    input.getAttribute('autocomplete') || ''
  ];

  if (input.id) {
    try {
      const label = document.querySelector(`label[for="${CSS.escape(input.id)}"]`);
      if (label?.textContent) parts.push(label.textContent);
    } catch {
      // Ignore invalid selector characters
    }
  }

  const parentLabel = el.closest('label');
  if (parentLabel?.textContent) parts.push(parentLabel.textContent);

  const prevSibling = el.previousElementSibling;
  if (prevSibling && prevSibling.textContent && prevSibling.textContent.length < 80) {
    parts.push(prevSibling.textContent);
  }

  return parts.join(' ').toLowerCase();
};

const isSensitiveField = (el: HTMLElement): boolean => {
  if (el instanceof HTMLInputElement) {
    const blockedTypes = new Set([
      'password',
      'hidden',
      'file',
      'submit',
      'button',
      'image',
      'reset',
      'checkbox',
      'radio'
    ]);
    if (blockedTypes.has((el.type || 'text').toLowerCase())) return true;
    if (el.disabled || el.readOnly) return true;
  } else if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    if (el.disabled) return true;
    if (el instanceof HTMLTextAreaElement && el.readOnly) return true;
  }

  return SENSITIVE_FIELD_REGEX.test(getFieldDescriptorText(el));
};

const setNativeInputValue = (
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  rawValue: string
): boolean => {
  if (el instanceof HTMLSelectElement) {
    const lowerVal = rawValue.toLowerCase();
    const matchedOpt = Array.from(el.options).find(
      (opt) =>
        opt.value.toLowerCase() === lowerVal ||
        opt.text.toLowerCase().includes(lowerVal)
    );
    if (!matchedOpt) return false;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      'value'
    )?.set;
    if (setter) setter.call(el, matchedOpt.value);
    else el.value = matchedOpt.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, rawValue);
  else el.value = rawValue;

  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
};

const findNavElementForView = (targetView: string): HTMLElement | null => {
  const keywords = VIEW_NAV_KEYWORDS[targetView] || [targetView];
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('nav button, aside button, header button, nav a, aside a')
  );

  for (const el of candidates) {
    if (!isElementVisible(el)) continue;
    const text = `${el.textContent || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`.toLowerCase();
    if (keywords.some((kw) => text.includes(kw.toLowerCase()))) {
      return el;
    }
  }
  return null;
};

export const VisualAutopilotOverlay: React.FC = () => {
  const [active, setActive] = useState(false);
  const [statusLabel, setStatusLabel] = useState('');
  const [completed, setCompleted] = useState(false);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number; clicking: boolean }>({
    x: typeof window !== 'undefined' ? window.innerWidth * 0.65 : 400,
    y: typeof window !== 'undefined' ? window.innerHeight * 0.5 : 300,
    clicking: false
  });
  const [highlight, setHighlight] = useState<HighlightBox | null>(null);

  const runIdRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  const clearPendingTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const sleep = useCallback((ms: number, expectedRunId: number): Promise<boolean> => {
    return new Promise((resolve) => {
      const id = window.setTimeout(() => {
        resolve(runIdRef.current === expectedRunId);
      }, ms);
      timersRef.current.push(id);
    });
  }, []);

  const stopAutopilot = useCallback(() => {
    runIdRef.current += 1;
    clearPendingTimers();
    setActive(false);
    setCompleted(false);
    setHighlight(null);
    setStatusLabel('');
    window.dispatchEvent(
      new CustomEvent('deenora:autopilot-status', { detail: { active: false } })
    );
  }, [clearPendingTimers]);

  const runAutopilotSequence = useCallback(
    async (payload: AutopilotPayload) => {
      runIdRef.current += 1;
      const myRunId = runIdRef.current;
      clearPendingTimers();

      const steps: AutopilotStep[] =
        Array.isArray(payload.steps) && payload.steps.length > 0
          ? payload.steps
          : [
              {
                target_view: payload.target_view,
                action_label: payload.action_label,
                prefill_hints: payload.prefill_hints
              }
            ];

      setActive(true);
      setCompleted(false);
      setHighlight(null);
      setCursorPos({
        x: Math.max(80, window.innerWidth * 0.72),
        y: Math.max(100, window.innerHeight * 0.62),
        clicking: false
      });

      window.dispatchEvent(
        new CustomEvent('deenora:autopilot-status', {
          detail: { active: true, label: steps[0]?.action_label || payload.action_label }
        })
      );

      let filledCount = 0;

      for (const step of steps) {
        if (runIdRef.current !== myRunId) return;

        const label = step.action_label || 'স্ক্রিন আপডেট হচ্ছে';
        setStatusLabel(label);

        // 1. Move virtual cursor toward matching navigation control if visible
        const navEl = findNavElementForView(step.target_view);
        if (navEl) {
          const rect = navEl.getBoundingClientRect();
          setCursorPos({
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
            clicking: false
          });
          setHighlight({
            left: Math.max(4, rect.left - 4),
            top: Math.max(4, rect.top - 4),
            width: rect.width + 8,
            height: rect.height + 8
          });

          if (!(await sleep(420, myRunId))) return;
          setCursorPos((prev) => ({ ...prev, clicking: true }));
          if (!(await sleep(180, myRunId))) return;
          setCursorPos((prev) => ({ ...prev, clicking: false }));
        } else {
          setCursorPos({
            x: window.innerWidth * 0.5,
            y: Math.min(180, window.innerHeight * 0.25),
            clicking: false
          });
          if (!(await sleep(320, myRunId))) return;
        }

        // 2. Navigate safely via App view listener
        window.dispatchEvent(
          new CustomEvent('deenora:navigate-view', {
            detail: { target_view: step.target_view }
          })
        );
        setHighlight(null);

        // Wait for destination screen to render
        if (!(await sleep(680, myRunId))) return;

        // 3. Safely prefill any non-sensitive matched fields (never auto-submit/delete)
        const hints = step.prefill_hints;
        if (hints && typeof hints === 'object') {
          const entries = Object.entries(hints).filter(
            ([, v]) => v !== null && v !== undefined && String(v).trim() !== ''
          );

          if (entries.length > 0) {
            const visibleInputs = Array.from(
              document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
                'input, textarea, select'
              )
            ).filter((el) => isElementVisible(el) && !isSensitiveField(el));

            const usedElements = new Set<HTMLElement>();

            for (const [hintKey, hintVal] of entries) {
              if (runIdRef.current !== myRunId) return;
              const keywords = HINT_FIELD_KEYWORDS[hintKey] || [hintKey.replace(/_/g, ' ')];

              const matchedEl = visibleInputs.find((el) => {
                if (usedElements.has(el)) return false;
                const desc = getFieldDescriptorText(el);
                return keywords.some((kw) => desc.includes(kw.toLowerCase()));
              });

              if (!matchedEl) continue;
              usedElements.add(matchedEl);

              try {
                matchedEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
              } catch {
                // Ignore scroll error
              }
              if (!(await sleep(220, myRunId))) return;

              const rect = matchedEl.getBoundingClientRect();
              setCursorPos({
                x: rect.left + Math.min(rect.width * 0.4, 80),
                y: rect.top + rect.height / 2,
                clicking: false
              });
              setHighlight({
                left: Math.max(4, rect.left - 4),
                top: Math.max(4, rect.top - 4),
                width: rect.width + 8,
                height: rect.height + 8
              });

              if (!(await sleep(360, myRunId))) return;
              setCursorPos((prev) => ({ ...prev, clicking: true }));
              matchedEl.focus();
              const updated = setNativeInputValue(matchedEl, String(hintVal));
              if (updated) filledCount += 1;
              if (!(await sleep(220, myRunId))) return;
              setCursorPos((prev) => ({ ...prev, clicking: false }));
            }
          }
        }
      }

      if (runIdRef.current !== myRunId) return;

      setCompleted(true);
      setStatusLabel(
        filledCount > 0
          ? 'তথ্য বসানো হয়েছে — যাচাই করে সেভ করুন'
          : `${steps[steps.length - 1]?.action_label || 'কাজ'} সম্পন্ন হয়েছে`
      );

      if (!(await sleep(2100, myRunId))) return;
      stopAutopilot();
    },
    [clearPendingTimers, sleep, stopAutopilot]
  );

  useEffect(() => {
    const handleRun = (e: Event) => {
      const customEvent = e as CustomEvent<AutopilotPayload>;
      if (!customEvent.detail?.target_view) return;
      runAutopilotSequence(customEvent.detail);
    };

    const handleStop = () => {
      stopAutopilot();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && active) {
        stopAutopilot();
      }
    };

    window.addEventListener('deenora:run-autopilot', handleRun);
    window.addEventListener('deenora:stop-autopilot', handleStop);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('deenora:run-autopilot', handleRun);
      window.removeEventListener('deenora:stop-autopilot', handleStop);
      window.removeEventListener('keydown', handleKeyDown);
      clearPendingTimers();
    };
  }, [active, clearPendingTimers, runAutopilotSequence, stopAutopilot]);

  if (!active || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[9985] pointer-events-none select-none" aria-live="polite">
      {/* Subtle active viewport border glow */}
      <div className="fixed inset-0 border-2 border-cyan-400/35 shadow-[inset_0_0_32px_rgba(34,211,238,0.12)] pointer-events-none transition-opacity duration-300" />

      {/* Target Highlight Ring */}
      {highlight && (
        <div
          className="fixed z-[9989] rounded-xl border-2 border-cyan-400 bg-cyan-400/10 shadow-[0_0_24px_rgba(34,211,238,0.65)] transition-all duration-300 pointer-events-none animate-pulse"
          style={{
            left: highlight.left,
            top: highlight.top,
            width: highlight.width,
            height: highlight.height
          }}
        />
      )}

      {/* Virtual AI Cursor */}
      <div
        className="fixed z-[9990] pointer-events-none transition-all duration-500 ease-out"
        style={{
          left: cursorPos.x,
          top: cursorPos.y,
          transform: cursorPos.clicking ? 'translate(-4px, -4px) scale(0.86)' : 'translate(-4px, -4px) scale(1)'
        }}
      >
        {/* Click Ripple */}
        {cursorPos.clicking && (
          <span className="absolute -left-3 -top-3 w-9 h-9 rounded-full bg-cyan-400/45 animate-ping" />
        )}

        {/* Glowing Pointer SVG */}
        <svg
          width="30"
          height="30"
          viewBox="0 0 28 28"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="drop-shadow-[0_4px_14px_rgba(59,130,246,0.75)]"
        >
          <path
            d="M4.5 3.5L22.5 11.8L14.5 14.3L11.8 22.5L4.5 3.5Z"
            fill="url(#deenoraCursorGrad)"
            stroke="#FFFFFF"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <defs>
            <linearGradient id="deenoraCursorGrad" x1="4" y1="3" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop stopColor="#22D3EE" />
              <stop offset="1" stopColor="#4F46E5" />
            </linearGradient>
          </defs>
        </svg>

        {/* Cursor Tag */}
        <div className="ml-5 -mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gradient-to-r from-indigo-600 to-cyan-500 text-white text-[10px] font-black tracking-wide shadow-lg border border-white/30 whitespace-nowrap">
          <Sparkles size={10} />
          <span>Deenora AI</span>
        </div>
      </div>

      {/* Floating Compact Status Pill with Instant Stop Button */}
      <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[9992] pointer-events-auto max-w-[92vw]">
        <div className="flex items-center gap-2.5 pl-3.5 pr-2 py-2 rounded-full bg-slate-950/92 text-white border border-cyan-400/40 shadow-[0_12px_36px_rgba(15,23,42,0.55)] backdrop-blur-md font-solaiman">
          {completed ? (
            <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
          ) : (
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-cyan-400" />
            </span>
          )}

          <span className="text-xs sm:text-sm font-bold truncate max-w-[60vw] sm:max-w-sm">
            {completed ? statusLabel : `Deenora AI কাজ করছে: ${statusLabel}`}
          </span>

          <button
            type="button"
            onClick={stopAutopilot}
            className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-black transition-colors cursor-pointer shrink-0 active:scale-95"
            title="অটোপাইলট বন্ধ করুন"
          >
            <Square size={10} fill="currentColor" />
            <span>থামান</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default VisualAutopilotOverlay;
