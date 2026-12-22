import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles, Square, CheckCircle2 } from 'lucide-react';

export interface AutopilotStep {
  target_view: string;
  action_label: string;
  click_target?: string;
  prefill_hints?: Record<string, string | number>;
}

export interface AutopilotPayload {
  target_view: string;
  action_label: string;
  click_target?: string;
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
  'student-form': ['ভর্তি', 'নতুন ছাত্র', 'add student', 'new student'],
  classes: ['শ্রেণি', 'শ্রেণী', 'ক্লাস', 'classes', 'জামাত'],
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
  class_name: ['শ্রেণি', 'শ্রেণী', 'ক্লাস', 'জামাত', 'class'],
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

const normalizeMatchText = (raw: string): string =>
  raw
    .replace(/\u09AF\u09BC/g, 'য়')
    .replace(/\u09A1\u09BC/g, 'ড়')
    .replace(/\u09A2\u09BC/g, 'ঢ়')
    .replace(/ী/g, 'ি')
    .replace(/ূ/g, 'ু')
    .replace(/ণ/g, 'ন')
    .replace(/[-–—_,.:;!?()[\]{}•✨✅⚙️📊]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const findNavElementForView = (targetView: string): HTMLElement | null => {
  const keywords = VIEW_NAV_KEYWORDS[targetView] || [targetView];
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('nav button, aside button, nav a, aside a')
  );

  for (const el of candidates) {
    if (!isElementVisible(el)) continue;
    if (el.closest('[data-deenora-agent-ui="true"]') || el.closest('[aria-label="Deenora AI Assistant"]')) continue;
    const text = normalizeMatchText(
      `${el.textContent || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`
    );
    if (keywords.some((kw) => text.includes(normalizeMatchText(kw)))) {
      return el;
    }
  }
  return null;
};

const findClickableElementByLabel = (targetLabel: string): HTMLElement | null => {
  const needle = normalizeMatchText(targetLabel);
  if (!needle) return null;
  const needleTokens = needle.split(' ').filter((t) => t.length >= 2);

  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('button, [role="tab"], a, [role="button"]')
  ).filter((el) => {
    if (!isElementVisible(el)) return false;
    if (el.closest('[data-deenora-agent-ui="true"]') || el.closest('[aria-label="Deenora AI Assistant"]')) {
      return false;
    }
    if (el instanceof HTMLButtonElement && el.disabled) return false;
    if (el.getAttribute('aria-disabled') === 'true') return false;
    return true;
  });

  // Prefer main-content tabs & buttons over sidebar/nav items when matching in-page controls
  const scoreElement = (el: HTMLElement): number => {
    const rawText = normalizeMatchText(
      `${el.textContent || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`
    );
    if (!rawText) return 0;

    const inNav = Boolean(el.closest('nav, aside'));
    const isTab = el.getAttribute('role') === 'tab';

    if (rawText === needle) return inNav ? 80 : isTab ? 120 : 105;
    if (rawText.includes(needle)) return inNav ? 45 : isTab ? 95 : 80;
    if (needle.includes(rawText) && rawText.length >= 3) return inNav ? 25 : 60;

    // Fuzzy Bengali/English token overlap scoring (e.g. "দৈনিক ক্যাশ-ক্লোজিং" -> "ক্যাশ ক্লোজিং")
    if (needleTokens.length > 0) {
      const hayTokens = rawText.split(' ').filter((t) => t.length >= 2);
      const matchedCount = needleTokens.filter((nt) =>
        hayTokens.some((ht) => ht === nt || ht.includes(nt) || nt.includes(ht))
      ).length;
      if (matchedCount > 0) {
        const ratio = matchedCount / needleTokens.length;
        if (ratio >= 0.6) {
          return Math.round((inNav ? 20 : isTab ? 72 : 62) * ratio);
        }
      }
    }

    return 0;
  };

  let bestEl: HTMLElement | null = null;
  let bestScore = 0;

  for (const el of candidates) {
    const score = scoreElement(el);
    if (score > bestScore) {
      bestScore = score;
      bestEl = el;
    }
  }

  return bestEl;
};

export const VisualAutopilotOverlay: React.FC = () => {
  const [isActive, setIsActive] = useState(false);
  const [statusLabel, setStatusLabel] = useState('');
  const [completed, setCompleted] = useState(false);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number; clicking: boolean }>({
    x: typeof window !== 'undefined' ? window.innerWidth * 0.65 : 400,
    y: typeof window !== 'undefined' ? window.innerHeight * 0.5 : 300,
    clicking: false
  });
  const [highlight, setHighlight] = useState<HighlightBox | null>(null);

  const isActiveRef = useRef(false);
  const runIdRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    isActiveRef.current = isActive;
  }, [isActive]);

  const cancelTimers = useCallback(() => {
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
    cancelTimers();
    isActiveRef.current = false;
    setIsActive(false);
    setCompleted(false);
    setHighlight(null);
    setStatusLabel('');
    window.dispatchEvent(
      new CustomEvent('deenora:autopilot-status', { detail: { active: false } })
    );
  }, [cancelTimers]);

  const runAutopilotSequence = useCallback(
    async (payload: AutopilotPayload) => {
      runIdRef.current += 1;
      const myRunId = runIdRef.current;
      cancelTimers();

      const steps: AutopilotStep[] =
        Array.isArray(payload.steps) && payload.steps.length > 0
          ? payload.steps
          : [
              {
                target_view: payload.target_view,
                action_label: payload.action_label,
                click_target: payload.click_target,
                prefill_hints: payload.prefill_hints
              }
            ];

      isActiveRef.current = true;
      setIsActive(true);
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

        // 1. Move virtual cursor toward matching sidebar/menu button if visible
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

          if (!(await sleep(380, myRunId))) return;
          setCursorPos((prev) => ({ ...prev, clicking: true }));
          if (!(await sleep(160, myRunId))) return;
          setCursorPos((prev) => ({ ...prev, clicking: false }));
        } else {
          setCursorPos({
            x: window.innerWidth * 0.5,
            y: Math.min(180, window.innerHeight * 0.25),
            clicking: false
          });
          if (!(await sleep(300, myRunId))) return;
        }

        // 2. Reliably dispatch deenora:navigate-view + backup native nav click when matched
        window.dispatchEvent(
          new CustomEvent('deenora:navigate-view', {
            detail: { target_view: step.target_view }
          })
        );

        if (navEl && step.target_view !== 'student-form' && step.target_view !== 'settings') {
          try {
            navEl.click();
          } catch {
            // Ignore backup click errors
          }
        }

        setHighlight(null);

        // Wait ~520ms for destination screen to render
        if (!(await sleep(520, myRunId))) return;

        // 2.5 In-Page Tab / Button Clicking when click_target is provided
        if (step.click_target && step.click_target.trim()) {
          let targetControl = findClickableElementByLabel(step.click_target);
          if (!targetControl) {
            // Brief retry in case destination tabs render asynchronously
            if (!(await sleep(280, myRunId))) return;
            targetControl = findClickableElementByLabel(step.click_target);
          }

          if (targetControl) {
            setStatusLabel(`${step.click_target} খোলা হচ্ছে`);
            try {
              targetControl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
            } catch {
              // Ignore scroll errors
            }
            if (!(await sleep(200, myRunId))) return;

            const rect = targetControl.getBoundingClientRect();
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

            if (!(await sleep(360, myRunId))) return;
            setCursorPos((prev) => ({ ...prev, clicking: true }));
            try {
              targetControl.click();
            } catch {
              // Ignore click error
            }
            if (!(await sleep(180, myRunId))) return;
            setCursorPos((prev) => ({ ...prev, clicking: false }));
            setHighlight(null);

            // Let tab/modal content settle before optional prefill
            if (!(await sleep(320, myRunId))) return;
          }
        }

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
              if (!(await sleep(200, myRunId))) return;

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

              if (!(await sleep(340, myRunId))) return;
              setCursorPos((prev) => ({ ...prev, clicking: true }));
              matchedEl.focus();
              const updated = setNativeInputValue(matchedEl, String(hintVal));
              if (updated) filledCount += 1;
              if (!(await sleep(200, myRunId))) return;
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

      if (!(await sleep(1800, myRunId))) return;
      stopAutopilot();
    },
    [cancelTimers, sleep, stopAutopilot]
  );

  // Register global autopilot listeners once — NEVER cancel active timers on state re-renders
  useEffect(() => {
    const handleRun = (e: Event) => {
      const customEvent = e as CustomEvent<AutopilotPayload>;
      if (!customEvent.detail?.target_view) return;
      void runAutopilotSequence(customEvent.detail);
    };

    const handleStop = () => {
      stopAutopilot();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isActiveRef.current) {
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
    };
  }, [runAutopilotSequence, stopAutopilot]);

  // Dedicated unmount-only timer cleanup
  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      cancelTimers();
    };
  }, [cancelTimers]);

  if (!isActive || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9985] pointer-events-none select-none"
      data-deenora-agent-ui="true"
      aria-live="polite"
    >
      {/* Subtle Clean Target Highlight Ring */}
      {highlight && (
        <div
          className="fixed z-[9989] rounded-xl border-2 border-indigo-500/80 bg-indigo-500/8 shadow-[0_0_0_4px_rgba(99,102,241,0.14)] transition-all duration-300 pointer-events-none"
          style={{
            left: highlight.left,
            top: highlight.top,
            width: highlight.width,
            height: highlight.height
          }}
        />
      )}

      {/* Minimal Virtual AI Pointer */}
      <div
        className="fixed z-[9990] pointer-events-none transition-all duration-500 ease-out"
        style={{
          left: cursorPos.x,
          top: cursorPos.y,
          transform: cursorPos.clicking
            ? 'translate(-4px, -4px) scale(0.88)'
            : 'translate(-4px, -4px) scale(1)'
        }}
      >
        {/* Subtle Click Ring */}
        {cursorPos.clicking && (
          <span className="absolute -left-2.5 -top-2.5 w-8 h-8 rounded-full bg-indigo-500/30 animate-ping" />
        )}

        {/* Crisp Monochrome Pointer SVG */}
        <svg
          width="26"
          height="26"
          viewBox="0 0 28 28"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="drop-shadow-[0_4px_10px_rgba(0,0,0,0.35)]"
        >
          <path
            d="M4.5 3.5L22.5 11.8L14.5 14.3L11.8 22.5L4.5 3.5Z"
            fill="#18181B"
            stroke="#FFFFFF"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </svg>

        {/* Minimal Cursor Tag */}
        <div className="ml-4 -mt-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900/95 text-white text-[10px] font-semibold tracking-tight shadow-md border border-zinc-700/80 whitespace-nowrap">
          <Sparkles size={9} />
          <span>Deenora AI</span>
        </div>
      </div>

      {/* Minimal Top Status Pill with Instant Stop Button */}
      <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[9992] pointer-events-auto max-w-[92vw]">
        <div className="flex items-center gap-2.5 pl-3.5 pr-2 py-2 rounded-full bg-zinc-900/95 text-white border border-zinc-700/80 shadow-xl backdrop-blur-md font-solaiman">
          {completed ? (
            <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
          ) : (
            <Sparkles size={14} className="text-indigo-400 shrink-0 animate-pulse" />
          )}

          <span className="text-xs sm:text-[13px] font-medium truncate max-w-[60vw] sm:max-w-sm">
            {completed ? statusLabel : `Deenora AI: ${statusLabel}`}
          </span>

          <button
            type="button"
            onClick={stopAutopilot}
            className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700 text-[11px] font-semibold transition-colors cursor-pointer shrink-0 active:scale-95"
            title="অটোপাইলট বন্ধ করুন"
          >
            <Square size={9} fill="currentColor" />
            <span>থামান</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default VisualAutopilotOverlay;
