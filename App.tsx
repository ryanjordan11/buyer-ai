import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { analyzeFacebookScreen } from './services/geminiService';
import { Buyer, ArchivedBuyerInteraction } from './types';
import BuyerCard from './components/BuyerCard';
import { 
  Users, 
  Monitor, 
  Activity, 
  Zap, 
  XCircle,
  RefreshCw,
  CheckCircle2,
  Archive,
  Brain,
  Eye,
  TrendingUp,
  Target,
  Clock,
  Search,
  Copy,
  AlertTriangle,
  Download,
  Trash2,
  SplitSquareVertical,
  Maximize2,
  Flame,
  Sparkles,
  Sliders,
  Play,
  Pause
} from 'lucide-react';

const App: React.FC = () => {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const isScanningRef = useRef(false);
  const [autoScanEnabled, setAutoScanEnabled] = useState(true);
  const [scanIntervalSeconds, setScanIntervalSeconds] = useState<number>(15); // Quota safe default (4 req/min)
  const [streamError, setStreamError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [quotaCooldownSeconds, setQuotaCooldownSeconds] = useState<number>(0);
  const quotaCooldownRef = useRef(0);
  
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [archivedInteractions, setArchivedInteractions] = useState<ArchivedBuyerInteraction[]>(() => {
    try {
      const saved = localStorage.getItem('buyer_intel_archive');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [lastScanTime, setLastScanTime] = useState<string | null>(null);
  const [lastBatchCount, setLastBatchCount] = useState<number | null>(null);
  const [totalScansCount, setTotalScansCount] = useState(0);
  
  const lastSamplePixelsRef = useRef<number[]>([]);
  const [currentPage, setCurrentPage] = useState<'main' | 'intelligence'>('main');
  const [activeTab, setActiveTab] = useState<'buyers' | 'archive' | 'guide'>('buyers');
  const [intentFilter, setIntentFilter] = useState<'all' | 'hot' | 'warm' | 'cold'>('all');
  const [intelSearch, setIntelSearch] = useState('');
  
  // Layout mode: 'split' (50/50 Half Screen), 'focus' (Cards focus)
  const [layoutMode, setLayoutMode] = useState<'split' | 'focus'>('split');

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Sync ref for immediate timer checks
  useEffect(() => {
    quotaCooldownRef.current = quotaCooldownSeconds;
  }, [quotaCooldownSeconds]);

  // Quota cooldown decrementer
  useEffect(() => {
    if (quotaCooldownSeconds <= 0) return;
    const timer = setInterval(() => {
      setQuotaCooldownSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [quotaCooldownSeconds]);

  // Persist Archive to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('buyer_intel_archive', JSON.stringify(archivedInteractions));
    } catch (e) {
      console.error("Failed saving to localStorage", e);
    }
  }, [archivedInteractions]);

  // Keep video element connected to mediaStream
  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  // Screen share starter with friendly error catching
  const startScreenShare = async () => {
    setStreamError(null);
    setApiError(null);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        throw new Error("Screen sharing is not supported by this browser environment.");
      }

      const mediaStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          displaySurface: 'browser',
          frameRate: { ideal: 15, max: 30 }
        },
        audio: false
      });

      mediaStream.getVideoTracks()[0].onended = () => {
        setStream(null);
      };

      setStream(mediaStream);
      setCurrentPage('main');
      setActiveTab('buyers');
    } catch (err: any) {
      console.warn("Screen share request handled:", err);
      const isUserCancelled = 
        err.name === 'NotAllowedError' || 
        err.name === 'AbortError' || 
        err.message?.includes('Permission denied') ||
        err.message?.includes('cancelled');

      if (isUserCancelled) {
        setStreamError("Screen capture selection was cancelled or permission was denied. Click 'Link Screen' again and select a window or tab to share.");
      } else {
        setStreamError(`Screen capture failed: ${err.message || 'Unknown error'}`);
      }
    }
  };

  const stopScreenShare = () => {
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
      setStream(null);
    }
  };

  const lastScanTimestampRef = useRef<number>(0);

  // Perform single frame capture and analysis
  const executeScan = useCallback(async (forced: boolean = false) => {
    if (!videoRef.current || !canvasRef.current || !stream || isScanningRef.current) return;
    
    // If quota cooldown is currently ticking down and not manually forced, pause
    if (quotaCooldownRef.current > 0 && !forced) {
      return;
    }

    const video = videoRef.current;
    const canvas = canvasRef.current;

    if (video.videoWidth === 0 || video.paused || video.ended) return;

    try {
      // 720p width maintains sharp Facebook OCR text while keeping payload fast
      const TARGET_WIDTH = 720;
      const ratio = video.videoWidth / (video.videoHeight || 1);
      canvas.width = TARGET_WIDTH;
      canvas.height = Math.round(TARGET_WIDTH / ratio);

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      // Light visual diff check: sample 16 points across frame to avoid calling API on static screen
      if (!forced) {
        const samplePoints: number[] = [];
        const stepX = Math.floor(canvas.width / 5);
        const stepY = Math.floor(canvas.height / 5);
        for (let x = stepX; x < canvas.width; x += stepX) {
          for (let y = stepY; y < canvas.height; y += stepY) {
            const pixel = ctx.getImageData(x, y, 1, 1).data;
            samplePoints.push(pixel[0] + pixel[1] + pixel[2]);
          }
        }

        if (lastSamplePixelsRef.current.length === samplePoints.length) {
          const diffCount = samplePoints.filter((val, i) => Math.abs(val - lastSamplePixelsRef.current[i]) > 20).length;
          // If less than 2 sample points changed and we scanned recently, skip static frame
          if (diffCount < 2 && lastScanTimestampRef.current > 0) {
            return; // Skip identical static screen to conserve free-tier quota
          }
        }
        lastSamplePixelsRef.current = samplePoints;
      }

      const base64Image = canvas.toDataURL('image/jpeg', 0.6).split(',')[1];
      if (!base64Image) return;

      isScanningRef.current = true;
      setIsScanning(true);
      setApiError(null);

      const { buyers: newBuyers, error, isQuotaExceeded, retryAfterSeconds } = await analyzeFacebookScreen(base64Image, forced);

      if (isQuotaExceeded) {
        const waitTime = retryAfterSeconds || 20;
        setQuotaCooldownSeconds(waitTime);
        setApiError(`Gemini free tier quota limit reached. Auto-cooling for ${waitTime}s before resuming.`);
      } else if (error) {
        setApiError(error);
      }

      lastScanTimestampRef.current = Date.now();
      setTotalScansCount(c => c + 1);
      setLastBatchCount(newBuyers.length);
      setLastScanTime(new Date().toLocaleTimeString());

      if (newBuyers.length > 0) {
        // Update live buyers feed (deduplicating by normalized name + comment)
        setBuyers(prev => {
          const seen = new Set(prev.map(b => `${b.name.trim().toLowerCase()}_${b.comment.trim().toLowerCase()}`));
          const uniqueNew = newBuyers.filter(b => !seen.has(`${b.name.trim().toLowerCase()}_${b.comment.trim().toLowerCase()}`));
          return [...uniqueNew, ...prev].slice(0, 150);
        });

        // Automatically archive into Buyer Intelligence CRM database
        setArchivedInteractions(prev => {
          const seenArchive = new Set(prev.map(a => `${a.name.trim().toLowerCase()}_${a.comment.trim().toLowerCase()}`));
          const toAdd = newBuyers.filter(b => !seenArchive.has(`${b.name.trim().toLowerCase()}_${b.comment.trim().toLowerCase()}`));

          if (toAdd.length === 0) return prev;

          const newArchiveItems: ArchivedBuyerInteraction[] = toAdd.map(b => ({
            buyerId: b.id,
            name: b.name,
            comment: b.comment,
            intent: b.intent,
            initialSuggestedReply: b.suggestedReply,
            finalReply: b.suggestedReply,
            commentTimestamp: b.timestamp,
            archivedAt: new Date().toISOString(),
          }));

          return [...newArchiveItems, ...prev];
        });
      }
    } catch (e: any) {
      console.warn("Frame capture handled:", e);
      setApiError(e?.message || "Failed to process video frame");
    } finally {
      isScanningRef.current = false;
      setIsScanning(false);
    }
  }, [stream]);

  const executeScanRef = useRef(executeScan);
  useEffect(() => {
    executeScanRef.current = executeScan;
  }, [executeScan]);

  // Stable sequential auto-scan scheduler: wait for previous scan to finish + interval
  useEffect(() => {
    if (!stream || !autoScanEnabled) return;
    let isMounted = true;
    let timer: any = null;

    const scheduleNext = () => {
      if (!isMounted) return;
      const intervalMs = Math.max(12000, scanIntervalSeconds * 1000);
      timer = setTimeout(async () => {
        if (!isMounted) return;
        if (quotaCooldownRef.current === 0) {
          await executeScanRef.current(false);
        }
        scheduleNext();
      }, intervalMs);
    };

    scheduleNext();

    return () => {
      isMounted = false;
      if (timer) clearTimeout(timer);
    };
  }, [stream, autoScanEnabled, scanIntervalSeconds]);

  const handleCopyAndArchiveReply = useCallback((buyer: Buyer, finalReply: string) => {
    setArchivedInteractions(prev => {
      const exists = prev.find(a => a.name === buyer.name && a.comment === buyer.comment);
      if (exists) {
        return prev.map(a => 
          a.name === buyer.name && a.comment === buyer.comment 
            ? { ...a, finalReply, archivedAt: new Date().toISOString() } 
            : a
        );
      }
      
      const archiveItem: ArchivedBuyerInteraction = {
        buyerId: buyer.id,
        name: buyer.name,
        comment: buyer.comment,
        intent: buyer.intent,
        initialSuggestedReply: buyer.suggestedReply,
        finalReply: finalReply,
        commentTimestamp: buyer.timestamp,
        archivedAt: new Date().toISOString(),
      };
      return [archiveItem, ...prev];
    });
  }, []);

  const exportCRMData = () => {
    const csvContent = "data:text/csv;charset=utf-8," 
      + ["Name,Comment,Intent,Suggested Reply,Archived Date",
        ...archivedInteractions.map(i => 
          `"${i.name.replace(/"/g, '""')}","${i.comment.replace(/"/g, '""')}","${i.intent}","${i.finalReply.replace(/"/g, '""')}","${i.archivedAt}"`
        )
      ].join("\n");

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `facebook_buyer_leads_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const intelStats = useMemo(() => ({
    total: archivedInteractions.length,
    hot: archivedInteractions.filter(i => i.intent === 'hot').length,
    warm: archivedInteractions.filter(i => i.intent === 'warm').length,
    unique: new Set(archivedInteractions.map(i => i.name.toLowerCase().trim())).size
  }), [archivedInteractions]);

  const filteredIntelligence = useMemo(() => 
    archivedInteractions.filter(i => 
      [i.name, i.comment, i.finalReply].some(t => t.toLowerCase().includes(intelSearch.toLowerCase()))
    ), [archivedInteractions, intelSearch]);

  const displayedBuyers = useMemo(() => {
    if (intentFilter === 'all') return buyers;
    return buyers.filter(b => b.intent === intentFilter);
  }, [buyers, intentFilter]);

  return (
    <div className="h-screen bg-[#0a0a0c] flex flex-col overflow-hidden text-white font-sans selection:bg-lime-400 selection:text-black">
      {/* Hidden offscreen elements for video capture */}
      <canvas ref={canvasRef} className="hidden" />

      {/* Main App Bar */}
      <header className="bg-[#121215] border-b border-white/10 px-6 py-3.5 flex items-center justify-between z-40 flex-shrink-0">
        <div className="flex items-center gap-3 cursor-pointer" onClick={() => setCurrentPage('main')}>
          <div className="w-10 h-10 rounded-xl bg-lime-400 flex items-center justify-center text-black font-black shadow-[0_0_15px_rgba(204,255,0,0.3)]">
            <Zap className="w-6 h-6 fill-black" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight leading-none">
              SocialBuyer <span className="text-lime-400">AI</span>
            </h1>
            <span className="text-[11px] font-bold text-gray-400 tracking-wider uppercase">
              Facebook Live & Comment Sales Radar
            </span>
          </div>
        </div>
        
        {/* Controls & Nav */}
        <div className="flex items-center gap-3">
          {/* Layout Mode Toggle (Split Half Screen / Focus) */}
          {currentPage === 'main' && stream && (
            <div className="hidden md:flex items-center bg-[#1a1a1e] p-1 rounded-xl border border-white/10 text-xs font-bold">
              <button
                onClick={() => setLayoutMode('split')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                  layoutMode === 'split' ? 'bg-lime-400 text-black shadow-md' : 'text-gray-400 hover:text-white'
                }`}
                title="Half Screen Split View (Video + Cards)"
              >
                <SplitSquareVertical className="w-3.5 h-3.5" />
                <span>50/50 Split View</span>
              </button>
              <button
                onClick={() => setLayoutMode('focus')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                  layoutMode === 'focus' ? 'bg-lime-400 text-black shadow-md' : 'text-gray-400 hover:text-white'
                }`}
                title="Expanded Buyer Feed"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Buyer Focus</span>
              </button>
            </div>
          )}

          {/* CRM / Intelligence Button */}
          <button 
            onClick={() => setCurrentPage(currentPage === 'intelligence' ? 'main' : 'intelligence')}
            className={`flex items-center gap-2 px-4 py-2 border rounded-xl text-xs font-extrabold uppercase tracking-wider transition-all ${
              currentPage === 'intelligence' 
                ? 'bg-lime-400 text-black border-lime-400 shadow-[0_0_12px_rgba(204,255,0,0.3)]' 
                : 'border-white/15 bg-white/5 text-gray-200 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Brain className="w-4 h-4 text-lime-400" />
            <span>CRM Database</span>
            <span className="ml-1 px-1.5 py-0.5 rounded-md bg-white/10 text-[10px]">
              {archivedInteractions.length}
            </span>
          </button>

          {/* Screen Link / Unlink Button */}
          <button 
            onClick={stream ? stopScreenShare : startScreenShare} 
            className={`flex items-center gap-2 px-5 py-2 border-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-md ${
              stream 
                ? 'border-red-500 bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white' 
                : 'border-lime-400 bg-lime-400 text-black hover:bg-lime-300 shadow-[0_0_15px_rgba(204,255,0,0.25)]'
            }`}
          >
            {stream ? <XCircle className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
            <span>{stream ? 'Stop Monitoring' : 'Link Screen'}</span>
          </button>
        </div>
      </header>

      {/* Screen Sharing Error Notice Banner */}
      {streamError && (
        <div className="bg-amber-500/15 border-b border-amber-500/30 px-6 py-3 flex items-center justify-between gap-4 text-amber-200 text-sm font-medium z-30">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-400 flex-shrink-0" />
            <span>{streamError}</span>
          </div>
          <div className="flex items-center gap-2">
            <button 
              onClick={startScreenShare}
              className="px-4 py-1.5 bg-amber-400 text-black text-xs font-black uppercase tracking-wider rounded-lg hover:bg-amber-300 transition-colors shadow"
            >
              Try Linking Again
            </button>
            <button 
              onClick={() => setStreamError(null)}
              className="px-2 py-1 text-xs text-amber-300 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* API Notice / Quota Cooldown Banner */}
      {quotaCooldownSeconds > 0 ? (
        <div className="bg-amber-500/15 border-b border-amber-500/30 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-amber-200 text-sm font-medium z-30 animate-pulse">
          <div className="flex items-center gap-3">
            <Clock className="w-4 h-4 text-amber-400 flex-shrink-0 animate-spin" />
            <span>
              <strong>Gemini Quota Guard:</strong> Free tier request limit reached. Auto-resuming live scans in <span className="font-mono text-base font-black text-amber-300 underline">{quotaCooldownSeconds}s</span>...
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button 
              onClick={() => {
                setQuotaCooldownSeconds(0);
                executeScan(true);
              }}
              className="px-3 py-1 bg-amber-400 text-black text-xs font-black uppercase tracking-wider rounded-lg hover:bg-amber-300 transition-colors shadow"
              title="Force scan now"
            >
              Scan Now
            </button>
            <button 
              onClick={() => {
                setQuotaCooldownSeconds(0);
                setApiError(null);
              }}
              className="text-xs text-amber-300 hover:text-white px-2 py-0.5"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : apiError ? (
        <div className="bg-red-500/15 border-b border-red-500/30 px-6 py-2.5 flex items-center justify-between gap-4 text-red-200 text-sm font-medium z-30">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-4 h-4 text-red-400 flex-shrink-0" />
            <span>AI Vision Engine Notice: {apiError}</span>
          </div>
          <button 
            onClick={() => setApiError(null)}
            className="text-xs text-red-300 hover:text-white px-2 py-0.5"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Main Content Area */}
      <main className="flex-1 flex overflow-hidden p-4 sm:p-6 gap-6">
        {currentPage === 'main' ? (
          <>
            {/* Left Screen Preview / Control Panel */}
            <div className={`flex flex-col bg-[#111114] rounded-3xl overflow-hidden relative border border-white/10 shadow-2xl transition-all duration-300 ${
              layoutMode === 'split' && stream ? 'w-full lg:w-1/2' : (!stream ? 'flex-1' : 'hidden lg:flex lg:w-1/3')
            }`}>
              {!stream ? (
                <div className="h-full flex flex-col items-center justify-center p-8 sm:p-12 text-center bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-lime-950/20 via-[#111114] to-[#0a0a0c]">
                  <div className="w-20 h-20 rounded-3xl bg-lime-400/10 border-2 border-lime-400/30 text-lime-400 flex items-center justify-center mb-6 shadow-[0_0_30px_rgba(204,255,0,0.15)]">
                    <Monitor className="w-10 h-10" />
                  </div>
                  <h2 className="text-3xl sm:text-5xl font-black tracking-tight uppercase mb-4 leading-tight">
                    Live Facebook <br /><span className="text-lime-400">Buyer Radar</span>
                  </h2>
                  <p className="text-gray-400 text-base sm:text-lg max-w-lg mb-8 leading-relaxed">
                    Stream your Facebook Live comments, Post comments, or Marketplace chat. Gemini 3.8 Flash extracts buyers, intent, and ready-to-use replies in real-time.
                  </p>
                  
                  <div className="flex flex-col sm:flex-row gap-4 items-center">
                    <button 
                      onClick={startScreenShare} 
                      className="px-8 py-4 bg-lime-400 hover:bg-lime-300 text-black font-black text-sm uppercase tracking-widest rounded-2xl shadow-[0_0_25px_rgba(204,255,0,0.35)] transition-all hover:scale-105 active:scale-95 flex items-center gap-3"
                    >
                      <Play className="w-5 h-5 fill-black" />
                      <span>Start Screen Link</span>
                    </button>
                  </div>

                  <div className="mt-12 grid grid-cols-3 gap-4 max-w-md w-full border-t border-white/10 pt-6 text-center">
                    <div>
                      <div className="text-lime-400 font-extrabold text-lg">720p</div>
                      <div className="text-xs text-gray-400 uppercase font-semibold">High-Res OCR</div>
                    </div>
                    <div>
                      <div className="text-lime-400 font-extrabold text-lg">Gemini 3.8</div>
                      <div className="text-xs text-gray-400 uppercase font-semibold">Vision Model</div>
                    </div>
                    <div>
                      <div className="text-lime-400 font-extrabold text-lg">Instant</div>
                      <div className="text-xs text-gray-400 uppercase font-semibold">Smart Replies</div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="h-full flex flex-col bg-black relative">
                  {/* Top Bar on Video Panel */}
                  <div className="bg-[#18181c] border-b border-white/10 px-4 py-3 flex items-center justify-between z-10">
                    <div className="flex items-center gap-3">
                      <div className={`w-3 h-3 rounded-full ${
                        quotaCooldownSeconds > 0 
                          ? 'bg-amber-400 animate-pulse' 
                          : isScanning 
                            ? 'bg-lime-400 animate-ping' 
                            : 'bg-emerald-400'
                      }`}></div>
                      <span className="text-xs font-black uppercase tracking-wider text-lime-400">
                        {quotaCooldownSeconds > 0 
                          ? `Cooling (${quotaCooldownSeconds}s)` 
                          : isScanning 
                            ? 'Scanning Live Frame...' 
                            : 'Active Screen Stream'}
                      </span>
                    </div>
                    
                    {/* Scan speed toggle */}
                    <div className="flex items-center gap-2">
                      <button 
                        onClick={() => setAutoScanEnabled(!autoScanEnabled)}
                        className={`px-3 py-1 rounded-lg text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 border transition-all ${
                          autoScanEnabled 
                            ? 'bg-lime-400/20 text-lime-300 border-lime-400/30' 
                            : 'bg-white/5 text-gray-400 border-white/10'
                        }`}
                        title={autoScanEnabled ? "Auto-Scanning Active" : "Auto-Scanning Paused"}
                      >
                        {autoScanEnabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                        <span>{autoScanEnabled ? 'Auto' : 'Paused'}</span>
                      </button>

                      <button
                        onClick={() => executeScan(true)}
                        disabled={isScanning}
                        className="px-3 py-1 bg-lime-400 text-black hover:bg-lime-300 disabled:opacity-50 rounded-lg text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 shadow transition-all cursor-pointer"
                        title="Force scan current frame immediately"
                      >
                        <RefreshCw className={`w-3 h-3 ${isScanning ? 'animate-spin' : ''}`} />
                        <span>Scan Now</span>
                      </button>
                    </div>
                  </div>

                  {/* Video Live Stream Frame */}
                  <div className="flex-1 relative bg-black flex items-center justify-center overflow-hidden">
                    <video 
                      ref={videoRef} 
                      autoPlay 
                      playsInline 
                      muted 
                      className="w-full h-full object-contain"
                    />

                    {/* Scanning radar laser overlay animation */}
                    {isScanning && (
                      <div className="absolute top-0 left-0 w-full h-1 bg-lime-400 shadow-[0_0_20px_#ccff00] animate-[scanLine_1.5s_linear_infinite] z-20"></div>
                    )}
                  </div>

                  {/* Bottom Stats Footer */}
                  <div className="bg-[#141418] border-t border-white/10 px-4 py-3 flex items-center justify-between text-xs text-gray-300">
                    <div className="flex items-center gap-4">
                      <div className="flex items-center gap-1.5">
                        <Eye className="w-3.5 h-3.5 text-lime-400" />
                        <span className="font-semibold">{lastBatchCount !== null ? `${lastBatchCount} found in last scan` : 'Awaiting comments'}</span>
                      </div>
                      <div className="hidden sm:flex items-center gap-1.5 text-gray-400">
                        <Clock className="w-3.5 h-3.5 text-lime-400" />
                        <span>{lastScanTime || 'Ready'}</span>
                      </div>
                    </div>
                    
                    {/* Interval speed selector */}
                    <div className="flex items-center gap-2">
                      <Sliders className="w-3 h-3 text-gray-400" />
                      <span className="text-[11px] font-bold text-gray-400 uppercase">Rate:</span>
                      <select 
                        value={scanIntervalSeconds} 
                        onChange={(e) => setScanIntervalSeconds(Number(e.target.value))}
                        className="bg-[#1f1f24] border border-white/10 text-white text-xs font-bold rounded px-2 py-1 outline-none"
                      >
                        <option value={15}>Quota-Safe (15s - 4 RPM)</option>
                        <option value={20}>Eco Mode (20s - 3 RPM)</option>
                        <option value={30}>Relaxed (30s - 2 RPM)</option>
                        <option value={12}>Standard (12s - 5 RPM)</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Right Buyer Feed & Intelligence Cards Panel (Big, readable fonts!) */}
            <aside className={`flex-1 bg-[#121215] flex flex-col rounded-3xl border border-white/10 shadow-2xl overflow-hidden ${
              layoutMode === 'focus' && stream ? 'w-full' : ''
            }`}>
              {/* Header Tabs with High Contrast */}
              <div className="flex bg-[#19191e] p-2 m-4 rounded-2xl gap-1.5 border border-white/5 flex-shrink-0">
                <button 
                  onClick={() => setActiveTab('buyers')} 
                  className={`flex-1 py-3 text-xs sm:text-sm font-black uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-2 ${
                    activeTab === 'buyers' 
                      ? 'bg-lime-400 text-black shadow-lg shadow-lime-400/20' 
                      : 'text-gray-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <Flame className="w-4 h-4" />
                  <span>Detected Buyers ({buyers.length})</span>
                </button>
                <button 
                  onClick={() => setActiveTab('archive')} 
                  className={`flex-1 py-3 text-xs sm:text-sm font-black uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-2 ${
                    activeTab === 'archive' 
                      ? 'bg-lime-400 text-black shadow-lg shadow-lime-400/20' 
                      : 'text-gray-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <Archive className="w-4 h-4" />
                  <span>Saved CRM ({archivedInteractions.length})</span>
                </button>
                <button 
                  onClick={() => setActiveTab('guide')} 
                  className={`flex-1 py-3 text-xs sm:text-sm font-black uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-2 ${
                    activeTab === 'guide' 
                      ? 'bg-lime-400 text-black shadow-lg shadow-lime-400/20' 
                      : 'text-gray-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Tips & Guide</span>
                </button>
              </div>

              {/* Intent Filter Chips */}
              {activeTab === 'buyers' && (
                <div className="px-5 mb-3 flex items-center justify-between gap-2 flex-shrink-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-gray-400 uppercase">Filter:</span>
                    {(['all', 'hot', 'warm', 'cold'] as const).map(f => (
                      <button 
                        key={f} 
                        onClick={() => setIntentFilter(f)} 
                        className={`px-3 py-1.5 text-xs font-black uppercase tracking-wider rounded-lg border transition-all ${
                          intentFilter === f 
                            ? 'bg-white text-black border-white shadow-md' 
                            : 'bg-white/5 text-gray-400 border-white/10 hover:text-white hover:border-white/30'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>

                  {buyers.length > 0 && (
                    <button
                      onClick={() => setBuyers([])}
                      className="text-xs text-gray-400 hover:text-red-400 flex items-center gap-1 font-bold transition-colors"
                      title="Clear current stream feed (saved in CRM)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear View</span>
                    </button>
                  )}
                </div>
              )}

              {/* Scrollable Feed with Big, Highly Readable Cards */}
              <div className="flex-1 overflow-y-auto custom-scrollbar px-5 pb-6 space-y-4">
                {activeTab === 'buyers' && (
                  <>
                    {displayedBuyers.length === 0 ? (
                      <div className="py-24 text-center text-gray-500 flex flex-col items-center justify-center">
                        <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mb-4 text-gray-400">
                          <Activity className="w-8 h-8 animate-pulse text-lime-400" />
                        </div>
                        <p className="text-lg font-bold text-gray-300">
                          {stream ? 'Scanning Facebook Feed for Buyers...' : 'Link Your Screen to Start'}
                        </p>
                        <p className="text-sm mt-2 max-w-sm text-gray-500">
                          When users type "sold", "price?", "dm me", or ask questions in your Facebook Live or comments, they will instantly appear here with customized 1-click smart replies.
                        </p>
                        {!stream && (
                          <button
                            onClick={startScreenShare}
                            className="mt-6 px-6 py-3 bg-lime-400 text-black font-black text-xs uppercase tracking-wider rounded-xl hover:bg-lime-300 transition-all shadow"
                          >
                            Link Screen Now
                          </button>
                        )}
                      </div>
                    ) : (
                      displayedBuyers.map(b => (
                        <BuyerCard 
                          key={b.id} 
                          buyer={b} 
                          onSaveReply={(id, r) => setBuyers(prev => prev.map(p => p.id === id ? {...p, suggestedReply: r} : p))} 
                          onCopyReply={handleCopyAndArchiveReply} 
                        />
                      ))
                    )}
                  </>
                )}

                {activeTab === 'archive' && (
                  <div className="space-y-4">
                    <div className="flex justify-between items-center bg-white/5 p-3 rounded-xl border border-white/10 mb-3">
                      <span className="text-xs font-bold text-gray-300 uppercase">
                        {archivedInteractions.length} Total Leads Captured
                      </span>
                      <button
                        onClick={exportCRMData}
                        disabled={archivedInteractions.length === 0}
                        className="px-3 py-1.5 bg-lime-400 text-black text-xs font-black uppercase tracking-wider rounded-lg hover:bg-lime-300 disabled:opacity-40 flex items-center gap-1.5 shadow"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Export CSV</span>
                      </button>
                    </div>

                    {archivedInteractions.length === 0 ? (
                      <div className="py-20 text-center text-gray-500">
                        <Archive className="w-12 h-12 mx-auto mb-3 text-gray-600" />
                        <p className="text-base font-bold text-gray-400">No CRM History Yet</p>
                        <p className="text-xs text-gray-500 mt-1">
                          Leads detected during live streams are automatically archived here.
                        </p>
                      </div>
                    ) : (
                      archivedInteractions.map((i, idx) => (
                        <div key={idx} className="bg-[#16161a] rounded-2xl border border-white/10 p-5 space-y-3 shadow-md">
                          <div className="flex justify-between items-start">
                            <div>
                              <h4 className="font-extrabold text-lg text-white">{i.name}</h4>
                              <span className="text-xs text-gray-400">{new Date(i.archivedAt).toLocaleString()}</span>
                            </div>
                            <span className={`px-2.5 py-1 rounded-full text-xs font-black uppercase ${
                              i.intent === 'hot' ? 'bg-red-500/20 text-red-400 border border-red-500/30' : 'bg-lime-400/20 text-lime-300 border border-lime-400/30'
                            }`}>
                              {i.intent}
                            </span>
                          </div>

                          <p className="text-base text-gray-200 bg-black/40 p-3 rounded-xl border border-white/5 font-medium">
                            "{i.comment}"
                          </p>

                          <div className="flex items-center justify-between gap-3 bg-lime-400/5 p-3 rounded-xl border border-lime-400/15">
                            <span className="text-sm text-lime-200 font-medium flex-1">
                              {i.finalReply}
                            </span>
                            <button
                              onClick={() => {
                                navigator.clipboard.writeText(i.finalReply);
                              }}
                              className="p-2 bg-lime-400 text-black hover:bg-lime-300 rounded-lg text-xs font-bold transition-all flex-shrink-0"
                              title="Copy Reply"
                            >
                              <Copy className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {activeTab === 'guide' && (
                  <div className="space-y-4 pt-2">
                    <div className="p-5 bg-lime-400/10 border border-lime-400/30 rounded-2xl">
                      <h4 className="text-sm font-black uppercase text-lime-300 mb-2 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-lime-400" /> Best Screen Sharing Practices
                      </h4>
                      <ul className="text-sm text-gray-200 space-y-2 leading-relaxed">
                        <li>• <strong>Share a single Tab or Window</strong> with Facebook Live or your Facebook post.</li>
                        <li>• Keep comments scrolling in view. The Vision Engine analyzes frames automatically.</li>
                        <li>• The OCR extracts the bold username above each comment to prevent confusing names with comment text.</li>
                      </ul>
                    </div>

                    <div className="p-5 bg-[#17171c] border border-white/10 rounded-2xl">
                      <h4 className="text-sm font-black uppercase text-gray-200 mb-3 flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-lime-400" /> Intent Classification Legend
                      </h4>
                      <div className="space-y-3 text-sm">
                        <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl">
                          <span className="text-red-400 font-black uppercase block mb-1">🔥 Hot Leads</span>
                          <span className="text-gray-300">Words like "sold", "mine", "claiming", "I'll take it", "send invoice". Immediate sales closures.</span>
                        </div>
                        <div className="p-3 bg-lime-400/10 border border-lime-400/20 rounded-xl">
                          <span className="text-lime-300 font-black uppercase block mb-1">⚡ Warm Inquiries</span>
                          <span className="text-gray-300">Questions like "how much?", "what size?", "available?", "do you ship to Florida?". High potential.</span>
                        </div>
                        <div className="p-3 bg-sky-400/10 border border-sky-400/20 rounded-xl">
                          <span className="text-sky-300 font-black uppercase block mb-1">❄️ Info Queries</span>
                          <span className="text-gray-300">General comments or compliments with product curiosity.</span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </aside>
          </>
        ) : (
          /* Buyer Intelligence Full CRM Dashboard View */
          <div className="flex-1 bg-[#101013] rounded-3xl border border-white/10 p-6 sm:p-8 overflow-y-auto custom-scrollbar">
            <div className="max-w-6xl mx-auto space-y-8">
              {/* Header */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-white/10 pb-6">
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-lime-400 text-black flex items-center justify-center font-black">
                    <Brain className="w-7 h-7" />
                  </div>
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-black uppercase tracking-tight">
                      Lead <span className="text-lime-400">Intelligence CRM</span>
                    </h2>
                    <p className="text-xs sm:text-sm text-gray-400">
                      Master database of all Facebook buyers identified across all sessions.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 w-full sm:w-auto">
                  <div className="relative flex-1 sm:w-72">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input 
                      type="text" 
                      placeholder="Search buyers or comments..." 
                      value={intelSearch} 
                      onChange={(e) => setIntelSearch(e.target.value)} 
                      className="w-full bg-[#18181c] border border-white/10 rounded-xl py-2.5 pl-10 pr-4 text-xs font-semibold focus:border-lime-400 outline-none text-white placeholder:text-gray-500"
                    />
                  </div>

                  <button
                    onClick={exportCRMData}
                    disabled={archivedInteractions.length === 0}
                    className="px-4 py-2.5 bg-lime-400 text-black font-extrabold text-xs uppercase tracking-wider rounded-xl hover:bg-lime-300 disabled:opacity-40 flex items-center gap-2 shadow"
                  >
                    <Download className="w-4 h-4" />
                    <span className="hidden sm:inline">Export CSV</span>
                  </button>
                </div>
              </div>

              {/* Stats Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                {[
                  { label: 'Total Leads Captured', value: intelStats.total, icon: Target, color: 'text-lime-400', bg: 'bg-lime-400/10 border-lime-400/20' },
                  { label: 'Hot Buyer Signals', value: intelStats.hot, icon: TrendingUp, color: 'text-red-400', bg: 'bg-red-500/10 border-red-500/20' },
                  { label: 'Warm Inquiries', value: intelStats.warm, icon: Sparkles, color: 'text-amber-400', bg: 'bg-amber-500/10 border-amber-500/20' },
                  { label: 'Unique Commenters', value: intelStats.unique, icon: Users, color: 'text-sky-400', bg: 'bg-sky-500/10 border-sky-500/20' }
                ].map((stat, i) => (
                  <div key={i} className={`p-5 rounded-2xl border ${stat.bg} flex flex-col justify-between`}>
                    <div className="flex justify-between items-start">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-gray-400">{stat.label}</span>
                      <stat.icon className={`w-5 h-5 ${stat.color}`} />
                    </div>
                    <p className="text-3xl font-black mt-3 text-white">{stat.value}</p>
                  </div>
                ))}
              </div>

              {/* Leads Table / List */}
              <div className="bg-[#16161b] rounded-2xl border border-white/10 divide-y divide-white/5 overflow-hidden">
                {filteredIntelligence.length === 0 ? (
                  <div className="py-24 text-center text-gray-500">
                    <Archive className="w-14 h-14 mx-auto mb-3 text-gray-600" />
                    <p className="text-lg font-bold text-gray-300">No CRM Leads Found</p>
                    <p className="text-sm text-gray-500 mt-1">Start screen monitoring on Facebook to automatically capture leads.</p>
                  </div>
                ) : (
                  filteredIntelligence.map((item, idx) => (
                    <div key={idx} className="p-6 flex flex-col sm:flex-row gap-5 items-start sm:items-center justify-between hover:bg-white/[0.02] transition-colors">
                      <div className="flex items-start sm:items-center gap-4 flex-1">
                        <div className="w-12 h-12 rounded-2xl bg-lime-400/15 border border-lime-400/30 text-lime-300 flex items-center justify-center font-black text-lg flex-shrink-0">
                          {item.name ? item.name.charAt(0).toUpperCase() : 'U'}
                        </div>
                        <div className="space-y-1.5 flex-1 min-w-0">
                          <div className="flex items-center gap-3">
                            <h4 className="text-lg font-extrabold text-white truncate">{item.name}</h4>
                            <span className={`px-2 py-0.5 rounded-full text-xs font-black uppercase ${
                              item.intent === 'hot' ? 'bg-red-500/20 text-red-400 border border-red-500/30' : 'bg-lime-400/20 text-lime-300 border border-lime-400/30'
                            }`}>
                              {item.intent}
                            </span>
                            <span className="text-xs text-gray-500">
                              {new Date(item.archivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                          <p className="text-base text-gray-200 font-medium">"{item.comment}"</p>
                          <div className="text-xs sm:text-sm text-lime-300/90 font-medium bg-lime-400/5 px-3 py-1.5 rounded-lg border border-lime-400/10 inline-block">
                            Reply: {item.finalReply}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-center">
                        <button 
                          onClick={() => navigator.clipboard.writeText(item.finalReply)} 
                          className="px-4 py-2 bg-white/10 hover:bg-lime-400 hover:text-black text-gray-200 text-xs font-extrabold uppercase rounded-xl transition-all flex items-center gap-1.5"
                          title="Copy Suggested Reply"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      <style>{`
        @keyframes scanLine {
          0% { transform: translateY(0); }
          50% { transform: translateY(300px); }
          100% { transform: translateY(0); }
        }
      `}</style>
    </div>
  );
};

export default App;
