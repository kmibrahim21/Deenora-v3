import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Camera, RefreshCw, X, Check, RotateCcw, AlertCircle, Loader2 } from 'lucide-react';
import { Language } from 'types';

interface LiveCameraCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (file: File, previewUrl: string) => void;
  onFallbackToNativeCamera?: (reason?: string) => void;
  lang: Language;
  isDark?: boolean;
}

export const LiveCameraCaptureModal: React.FC<LiveCameraCaptureModalProps> = ({
  isOpen,
  onClose,
  onCapture,
  onFallbackToNativeCamera,
  lang,
  isDark = false,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('user');
  const [startingCamera, setStartingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string>('');

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // Ignore
      }
    }
  }, []);

  const clearPreview = useCallback(() => {
    setCapturedBlob(null);
    setCapturedPreviewUrl((prev) => {
      if (prev && prev.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(prev);
        } catch {
          // Ignore
        }
      }
      return '';
    });
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopStream();
      setCameraError(null);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const msg =
          lang === 'bn'
            ? 'এই ব্রাউজারে সরাসরি লাইভ ক্যামেরা সমর্থিত নয়। ডিভাইস ক্যামেরা দিয়ে ছবি তুলুন।'
            : 'Live camera is not supported in this browser. Opening device camera.';
        setCameraError(msg);
        if (onFallbackToNativeCamera) {
          onFallbackToNativeCamera(msg);
        }
        return;
      }

      setStartingCamera(true);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 960 },
            height: { ideal: 960 },
          },
          audio: false,
        });

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err: any) {
        stopStream();
        const errName = String(err?.name || '');
        const msg =
          errName === 'NotAllowedError' || errName === 'PermissionDeniedError'
            ? lang === 'bn'
              ? 'ক্যামেরা ব্যবহারের অনুমতি পাওয়া যায়নি। ফোনের ক্যামেরা অ্যাপ দিয়ে ছবি তুলুন।'
              : 'Camera permission denied. Falling back to device camera.'
            : lang === 'bn'
              ? 'লাইভ ক্যামেরা চালু করা যায়নি। বিকল্প ক্যামেরা ব্যবহার করুন।'
              : 'Could not start live camera. Falling back to device camera.';
        setCameraError(msg);
        if (onFallbackToNativeCamera) {
          onFallbackToNativeCamera(msg);
        }
      } finally {
        setStartingCamera(false);
      }
    },
    [lang, onFallbackToNativeCamera, stopStream]
  );

  useEffect(() => {
    if (!isOpen) {
      stopStream();
      clearPreview();
      setCameraError(null);
      return;
    }

    if (!capturedPreviewUrl) {
      startCamera(facingMode);
    }

    return () => {
      stopStream();
    };
  }, [isOpen, facingMode, capturedPreviewUrl, startCamera, stopStream, clearPreview]);

  useEffect(() => {
    return () => {
      stopStream();
    };
  }, [stopStream]);

  const handleClose = () => {
    stopStream();
    clearPreview();
    onClose();
  };

  const handleSwitchCamera = () => {
    setFacingMode((prev) => (prev === 'user' ? 'environment' : 'user'));
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    // Center crop to passport portrait/square aspect (max 600px)
    const size = Math.min(vw, vh);
    const sx = Math.max(0, (vw - size) / 2);
    const sy = Math.max(0, (vh - size) / 2);
    const targetSize = Math.min(600, size);

    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (facingMode === 'user') {
      ctx.save();
      ctx.translate(targetSize, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(video, sx, sy, size, size, 0, 0, targetSize, targetSize);
      ctx.restore();
    } else {
      ctx.drawImage(video, sx, sy, size, size, 0, 0, targetSize, targetSize);
    }

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        stopStream();
        const url = URL.createObjectURL(blob);
        setCapturedBlob(blob);
        setCapturedPreviewUrl(url);
      },
      'image/jpeg',
      0.84
    );
  };

  const handleRetake = () => {
    clearPreview();
  };

  const handleUsePhoto = () => {
    if (!capturedBlob || !capturedPreviewUrl) return;
    const file = new File([capturedBlob], `student_camera_${Date.now()}.jpg`, {
      type: 'image/jpeg',
    });
    const urlToKeep = capturedPreviewUrl;
    stopStream();
    setCapturedBlob(null);
    setCapturedPreviewUrl('');
    onCapture(file, urlToKeep);
    onClose();
  };

  if (!isOpen) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[120] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200"
      onClick={handleClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-md rounded-[2rem] border overflow-hidden shadow-2xl ${
          isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Header */}
        <div
          className={`px-5 py-4 border-b flex items-center justify-between ${
            isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-100 bg-slate-50/70'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600/15 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Camera size={18} />
            </div>
            <div>
              <h3 className="text-sm font-black font-noto">
                {lang === 'bn' ? 'লাইভ ক্যামেরায় ছবি তুলুন' : 'Take Student Photo'}
              </h3>
              <p className="text-[10px] font-bold text-slate-400 font-noto">
                {capturedPreviewUrl
                  ? lang === 'bn'
                    ? 'ছবিটি যাচাই করুন'
                    : 'Review captured photo'
                  : lang === 'bn'
                    ? 'ফ্রেমের ভেতরে মুখ ঠিকমতো রাখুন'
                    : 'Align face inside the guide'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              isDark ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
            }`}
          >
            <X size={18} />
          </button>
        </div>

        {/* Viewport */}
        <div className="p-5 space-y-4">
          <div className="relative w-full aspect-square max-h-[360px] mx-auto rounded-3xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
            {capturedPreviewUrl ? (
              <img
                src={capturedPreviewUrl}
                alt={lang === 'bn' ? 'তোলা ছবি' : 'Captured preview'}
                className="w-full h-full object-cover"
              />
            ) : (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${facingMode === 'user' ? '-scale-x-100' : ''}`}
                />
                {/* Face guide overlay */}
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-56 h-64 rounded-[46%] border-2 border-dashed border-white/75 shadow-[0_0_0_9999px_rgba(2,6,23,0.38)]" />
                </div>
                {startingCamera && (
                  <div className="absolute inset-0 bg-slate-950/60 flex flex-col items-center justify-center gap-2 text-white">
                    <Loader2 className="animate-spin" size={28} />
                    <span className="text-xs font-bold font-noto">
                      {lang === 'bn' ? 'ক্যামেরা চালু হচ্ছে...' : 'Starting camera...'}
                    </span>
                  </div>
                )}
                {cameraError && (
                  <div className="absolute inset-0 bg-slate-950/90 p-6 flex flex-col items-center justify-center text-center gap-2 text-white">
                    <AlertCircle size={32} className="text-amber-400" />
                    <p className="text-xs font-bold font-noto leading-relaxed">{cameraError}</p>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Controls */}
          {capturedPreviewUrl ? (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handleRetake}
                className={`h-12 rounded-2xl border-2 font-black text-xs font-noto flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer ${
                  isDark ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <RotateCcw size={16} />
                <span>{lang === 'bn' ? 'আবার তুলুন' : 'Retake'}</span>
              </button>
              <button
                type="button"
                onClick={handleUsePhoto}
                className="h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs font-noto flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/25 active:scale-95 transition-all cursor-pointer"
              >
                <Check size={16} strokeWidth={3} />
                <span>{lang === 'bn' ? 'ব্যবহার করুন' : 'Use Photo'}</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleSwitchCamera}
                disabled={startingCamera}
                title={lang === 'bn' ? 'ক্যামেরা পরিবর্তন করুন' : 'Switch Camera'}
                className={`h-12 px-4 rounded-2xl border-2 font-black text-xs font-noto flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer disabled:opacity-50 ${
                  isDark ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <RefreshCw size={16} />
                <span className="hidden sm:inline">{lang === 'bn' ? 'ক্যামেরা ঘোরান' : 'Switch'}</span>
              </button>
              <button
                type="button"
                onClick={handleCapturePhoto}
                disabled={startingCamera || Boolean(cameraError)}
                className="flex-1 h-12 rounded-2xl bg-[#2563EB] hover:bg-blue-500 text-white font-black text-sm font-noto flex items-center justify-center gap-2 shadow-lg shadow-blue-600/25 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
              >
                <Camera size={18} />
                <span>{lang === 'bn' ? 'ছবি তুলুন' : 'Capture'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default LiveCameraCaptureModal;
