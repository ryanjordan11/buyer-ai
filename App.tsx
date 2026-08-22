
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { analyzeFacebookScreen, connectLiveAssistant } from './services/geminiService';
import { Buyer, ArchivedBuyerInteraction } from './types';
import BuyerCard from './components/BuyerCard';
import { 
  Users, 
  Monitor, 
  Activity, 
  Zap, 
  XCircle,
  Filter,
  X,
  RefreshCw,
  FileText,
  CheckCircle2,
  Mic,
  MicOff,
  Archive,
  Brain,
  Eye,
  TrendingUp,
  Target,
  Clock,
  Search,
  Copy,
  Wind,
  AlertCircle
} from 'lucide-react';

const App: React.FC = () => {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const isScanningRef = useRef(false);
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [archivedInteractions, setArchivedInteractions] = useState<ArchivedBuyerInteraction[]>(() => {
    const saved = localStorage.getItem('buyer_intel_archive');
    return saved ? JSON.parse(saved) : [];
  });
  const [lastScanTime, setLastScanTime] = useState<string | null>(null);
  const [hasMotion, setHasMotion] = useState(false);
  const [lastBatchCount, setLastBatchCount] = useState<number | null>(null);
  
  const lastFrameHashRef = useRef<string>('');
  const [currentPage, setCurrentPage] = useState<'main' | 'intelligence'>('main');
  const [activeTab, setActiveTab] = useState<'buyers' | 'guide' | 'archive'>('guide');
  const [intentFilter, setIntentFilter] = useState<'all' | 'hot' | 'warm' | 'cold'>('all');
  const [intelSearch, setIntelSearch] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const previewVideoRef = useRef<HTMLVideoElement>(null);

  // Persist Archive
  useEffect(() => {
    localStorage.setItem('buyer_intel_archive', JSON.stringify(archivedInteractions));
  }, [archivedInteractions]);

  // Live Assistant Refs
  const [isLiveActive, setIsLiveActive] = useState(false);
  const [isLiveConnecting, setIsLiveConnecting] = useState(false);
  const sessionRef = useRef<any>(null);
  const nextStartTimeRef = useRef(0);
  const audioSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const startLiveAssistant = async () => {
    if (isLiveActive) {
      sessionRef.current?.close();
      setIsLiveActive(false);
      return;
    }
    setIsLiveConnecting(true);
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const inputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      const outputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      
      const sessionPromise = connectLiveAssistant({
        onopen: () => {
          setIsLiveActive(true);
          setIsLiveConnecting(false);
          const source = inputCtx.createMediaStreamSource(micStream);
          const processor = inputCtx.createScriptProcessor(4096, 1, 1);
          processor.onaudioprocess = (e) => {
            const inputData = e.inputBuffer.getChannelData(0);
            const int16 = new Int16Array(inputData.length);
            for (let i = 0; i < inputData.length; i++) int16[i] = inputData[i] * 32768;
            sessionPromise.then(session => session.sendRealtimeInput({
              media: { data: btoa(String.fromCharCode(...new Uint8Array(int16.buffer))), mimeType: 'audio/pcm;rate=16000' }
            }));
          };
          source.connect(processor);
          processor.connect(inputCtx.destination);
        },
        onmessage: async (msg: any) => {
          if (msg.serverContent?.modelTurn?.parts[0]?.inlineData?.data) {
            const binary = atob(msg.serverContent.modelTurn.parts[0].inlineData.data);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            
            const dataInt16 = new Int16Array(bytes.buffer);
            const buffer = outputCtx.createBuffer(1, dataInt16.length, 24000);
            const channelData = buffer.getChannelData(0);
            for (let i = 0; i < dataInt16.length; i++) channelData[i] = dataInt16[i] / 32768.0;

            const source = outputCtx.createBufferSource();
            source.buffer = buffer;
            source.connect(outputCtx.destination);
            nextStartTimeRef.current = Math.max(nextStartTimeRef.current, outputCtx.currentTime);
            source.start(nextStartTimeRef.current);
            nextStartTimeRef.current += buffer.duration;
            audioSourcesRef.current.add(source);
          }
        },
        onclose: () => setIsLiveActive(false),
        onerror: () => setIsLiveActive(false)
      });
      sessionRef.current = await sessionPromise;
    } catch (e) {
      setIsLiveConnecting(false);
    }
  };

  const startScreenShare = async () => {
    try {
      const mediaStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      mediaStream.getVideoTracks()[0].onended = () => setStream(null);
      setStream(mediaStream);
      setCurrentPage('main');
      setActiveTab('buyers');
    } catch (err) {
      console.error("Link failed", err);
    }
  };

  const captureFrame = useCallback(async () => {
    if (!videoRef.current || !canvasRef.current || !stream || isScanningRef.current) return;
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (video.videoWidth === 0 || video.paused) return;
    
    // ADJUSTED RESOLUTION: 720px is faster and still legible
    const TARGET_WIDTH = 720;
    const ratio = video.videoWidth / video.videoHeight;
    canvas.width = TARGET_WIDTH;
    canvas.height = TARGET_WIDTH / ratio;
    
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    
    // MOTION DETECTION: Using a slightly higher quality hash to ensure tiny scrolls trigger a scan
    const checkData = canvas.toDataURL('image/jpeg', 0.1); 
    if (checkData === lastFrameHashRef.current) {
      setHasMotion(false);
      return;
    }
    lastFrameHashRef.current = checkData;
    setHasMotion(true);

    const base64Image = canvas.toDataURL('image/jpeg', 0.5).split(',')[1];
    
    if (isLiveActive && sessionRef.current) {
      sessionRef.current.sendRealtimeInput({
        media: { data: base64Image, mimeType: 'image/jpeg' }
      });
    }

    isScanningRef.current = true;
    setIsScanning(true);
    try {
      const { buyers: newBuyers } = await analyzeFacebookScreen(base64Image); 
      setLastBatchCount(newBuyers.length);
      if (newBuyers.length > 0) {
        setBuyers(prev => {
          const existing = new Set(prev.map(b => `${b.name}-${b.comment}`));
          const filtered = newBuyers.filter(b => !existing.has(`${b.name}-${b.comment}`));
          return [...filtered, ...prev].slice(0, 100);
        });
        
        setArchivedInteractions(prev => {
          const existingArchive = new Set(prev.map(a => `${a.name}-${a.comment}`));
          const newToArchive = newBuyers.filter(b => !existingArchive.has(`${b.name}-${b.comment}`));
          
          if (newToArchive.length === 0) return prev;
          
          const archiveItems: ArchivedBuyerInteraction[] = newToArchive.map(b => ({
            buyerId: b.id,
            name: b.name,
            comment: b.comment,
            intent: b.intent,
            initialSuggestedReply: b.suggestedReply,
            finalReply: b.suggestedReply,
            commentTimestamp: b.timestamp,
            archivedAt: new Date().toISOString(),
          }));
          
          return [...archiveItems, ...prev];
        });
      }
      setLastScanTime(new Date().toLocaleTimeString());
    } catch (e) {
      console.error("Scanning Error:", e);
    } finally {
      isScanningRef.current = false;
      setIsScanning(false);
    }
  }, [stream, isLiveActive]);

  useEffect(() => {
    if (!stream) return;
    // 2s interval for high responsiveness
    const interval = setInterval(captureFrame, 2000); 
    return () => clearInterval(interval);
  }, [stream, captureFrame]);

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
    if (previewVideoRef.current && stream) {
      previewVideoRef.current.srcObject = stream;
    }
  }, [stream, showPreview, currentPage]);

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
    setBuyers(prev => prev.filter(b => b.id !== buyer.id));
  }, []);

  const intelStats = useMemo(() => ({
    total: archivedInteractions.length,
    hot: archivedInteractions.filter(i => i.intent === 'hot').length,
    unique: new Set(archivedInteractions.map(i => i.name)).size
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
    <div className="h-screen bg-black flex flex-col overflow-hidden text-white font-['Space_Grotesk']">
      <video ref={videoRef} autoPlay playsInline muted className="absolute opacity-0 -z-50 w-px h-px" />
      <canvas ref={canvasRef} className="hidden" />

      <header className="bg-surface-header border-b border-white/5 px-8 py-4 flex items-center justify-between z-50">
        <div className="flex items-center gap-3 cursor-pointer" onClick={() => setCurrentPage('main')}>
          <Zap className="text-accent w-6 h-6 neon-text" />
          <h1 className="text-2xl font-black uppercase tracking-tighter">Buyer<span className="text-accent">AI</span></h1>
        </div>
        
        <div className="flex items-center gap-4">
          <button onClick={() => setCurrentPage(currentPage === 'intelligence' ? 'main' : 'intelligence')}
            className={`flex items-center gap-2 px-5 py-2 border rounded-full text-[10px] font-black uppercase tracking-widest transition-all ${currentPage === 'intelligence' ? 'bg-accent text-black' : 'border-white/10 text-gray-400'}`}>
            <Brain className="w-3 h-3" /> Intelligence
          </button>
          <button onClick={startLiveAssistant} disabled={isLiveConnecting}
            className={`flex items-center gap-2 px-5 py-2 border rounded-full text-[10px] font-black uppercase tracking-widest transition-all ${isLiveActive ? 'bg-accent text-black' : 'border-white/10 text-gray-400'}`}>
            {isLiveActive ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />} {isLiveActive ? 'Live' : 'Voice'}
          </button>
          <button onClick={stream ? () => setStream(null) : startScreenShare} 
            className={`flex items-center gap-2 px-6 py-2 border text-xs font-black uppercase tracking-widest transition-all ${stream ? 'border-red-500 text-red-500' : 'border-accent text-accent'}`}>
            {stream ? <XCircle className="w-4 h-4" /> : <Monitor className="w-4 h-4" />} {stream ? 'Stop' : 'Link'}
          </button>
        </div>
      </header>

      <main className="flex-1 flex overflow-hidden p-6 gap-6">
        {currentPage === 'main' ? (
          <>
            <div className="flex-1 flex flex-col bg-black rounded-3xl overflow-hidden relative border border-white/5 bg-[radial-gradient(circle_at_center,_var(--tw-gradient-from)_0%,_transparent_70%)] from-accent/5">
              {!stream ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-12 text-center">
                  <h2 className="text-6xl font-black tracking-tighter uppercase mb-4">Neural <span className="text-accent">Monitoring</span></h2>
                  <p className="text-gray-500 mb-12">Capture Facebook buyers in real-time. Link your screen to begin.</p>
                  <button onClick={startScreenShare} className="px-12 py-5 border-2 border-accent text-accent hover:bg-accent hover:text-black font-black uppercase tracking-widest transition-all">Start Pulse</button>
                </div>
              ) : (
                <div className="h-full flex flex-col items-center justify-center relative p-12">
                  <div className="relative w-full max-w-2xl aspect-video rounded-3xl border border-accent/10 bg-surface-header/10 backdrop-blur-sm flex flex-col items-center justify-center overflow-hidden">
                    <div className="absolute inset-0 bg-[linear-gradient(rgba(204,255,0,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(204,255,0,0.02)_1px,transparent_1px)] bg-[size:40px_40px]"></div>
                    <div className="relative z-10 flex flex-col items-center">
                      <Zap className={`w-16 h-16 text-accent mb-6 ${isScanning ? 'animate-bounce' : 'animate-pulse'}`} />
                      <div className="text-center">
                        <div className="flex items-center justify-center gap-2 mb-2">
                          <div className={`w-2 h-2 rounded-full ${hasMotion ? 'bg-accent shadow-[0_0_8px_#ccff00]' : 'bg-gray-700'}`}></div>
                          <span className="text-[10px] font-black uppercase tracking-widest text-accent">{isScanning ? 'Syncing...' : (hasMotion ? 'Active Monitoring' : 'Screen Static')}</span>
                        </div>
                        <h3 className="text-2xl font-black uppercase tracking-tighter">Vision <span className="text-accent">Engine</span></h3>
                        {lastBatchCount !== null && (
                          <p className="text-[10px] text-gray-500 mt-2 font-bold uppercase tracking-widest">
                            Last Scan: {lastBatchCount} Buyers found
                          </p>
                        )}
                      </div>
                    </div>
                    {isScanning && <div className="absolute top-0 left-0 w-full h-1 bg-accent/40 shadow-[0_0_15px_#ccff00] animate-[scanLine_1.5s_linear_infinite]"></div>}
                  </div>
                  <div className="mt-8 flex gap-6 px-6 py-3 bg-white/5 border border-white/10 rounded-full text-[9px] font-black uppercase tracking-widest text-gray-500">
                    <div className="flex items-center gap-2"><Eye className="w-3 h-3 text-accent" /> 720px OCR</div>
                    <div className="w-px h-3 bg-white/10"></div>
                    <div className="flex items-center gap-2"><Wind className="w-3 h-3 text-accent" /> Low Latency</div>
                    <div className="w-px h-3 bg-white/10"></div>
                    <div className="flex items-center gap-2"><Clock className="w-3 h-3 text-accent" /> {lastScanTime || 'Ready'}</div>
                  </div>
                  
                  <button 
                    onClick={() => setShowPreview(!showPreview)}
                    className="mt-6 px-6 py-2 border border-white/10 rounded-full text-xs font-bold uppercase tracking-widest text-gray-400 hover:text-white hover:border-white/30 transition-all"
                  >
                    {showPreview ? 'Hide Screen Preview' : 'Show Screen Preview'}
                  </button>
                </div>
              )}
              
              {showPreview && stream && (
                <div className="absolute inset-0 z-20 bg-black">
                  <video 
                    ref={previewVideoRef} 
                    autoPlay 
                    playsInline 
                    muted 
                    className="w-full h-full object-contain"
                  />
                  <div className="absolute bottom-6 left-0 w-full flex justify-center">
                    <button 
                      onClick={() => setShowPreview(false)}
                      className="px-6 py-2 bg-black/50 backdrop-blur-md border border-white/10 rounded-full text-xs font-bold uppercase tracking-widest text-white hover:bg-black/80 transition-all shadow-xl"
                    >
                      Close Preview
                    </button>
                  </div>
                  {isScanning && (
                    <div className="absolute top-0 left-0 w-full h-1 bg-accent/40 shadow-[0_0_15px_#ccff00] animate-[scanLine_1.5s_linear_infinite] z-30"></div>
                  )}
                </div>
              )}
            </div>

            <aside className="w-[440px] bg-white flex flex-col rounded-3xl border border-gray-200 shadow-2xl overflow-hidden text-black">
              <div className="flex bg-gray-100 p-2 m-4 rounded-2xl gap-1">
                {['buyers', 'archive', 'guide'].map(t => (
                  <button key={t} onClick={() => setActiveTab(t as any)} className={`flex-1 py-3 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all ${activeTab === t ? 'bg-accent text-black shadow-md' : 'text-gray-500 hover:bg-gray-200'}`}>{t}</button>
                ))}
              </div>

              {activeTab === 'buyers' && (
                <div className="px-6 mb-4 flex gap-2">
                  {['all', 'hot', 'warm', 'cold'].map(f => (
                    <button key={f} onClick={() => setIntentFilter(f as any)} className={`px-3 py-1 text-[8px] font-black uppercase border rounded-full transition-all ${intentFilter === f ? 'bg-black text-white border-black' : 'text-gray-400 border-gray-200 hover:border-gray-400'}`}>{f}</button>
                  ))}
                </div>
              )}

              <div className="flex-1 overflow-y-auto custom-scrollbar px-6 pb-6">
                {activeTab === 'buyers' && (
                  <div className="space-y-4">
                    {displayedBuyers.length === 0 ? (
                      <div className="py-32 text-center opacity-20">
                        <Activity className="w-12 h-12 mx-auto mb-4" />
                        <p className="text-[10px] font-black uppercase tracking-widest">Waiting for Buyers</p>
                        <p className="text-[8px] mt-2 italic">Scroll through comments on Facebook</p>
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
                  </div>
                )}
                {activeTab === 'archive' && (
                  <div className="space-y-4">
                    {archivedInteractions.length === 0 ? (
                      <div className="py-24 text-center opacity-20"><Archive className="w-10 h-10 mx-auto mb-4" /><p className="text-[10px] font-black uppercase">No History</p></div>
                    ) : (
                      archivedInteractions.slice(0, 20).map((i, idx) => (
                        <div key={idx} className="bg-gray-50 rounded-xl border p-4 group">
                          <div className="flex justify-between items-center mb-2">
                            <h4 className="font-bold text-gray-900">{i.name}</h4>
                            <span className="text-[8px] text-gray-400 font-bold">{new Date(i.archivedAt).toLocaleDateString()}</span>
                          </div>
                          <p className="text-xs text-gray-500 mb-2 italic">"{i.comment}"</p>
                          <div className="bg-white p-2 rounded border text-[10px] text-gray-700 border-l-2 border-accent">{i.finalReply}</div>
                        </div>
                      ))
                    )}
                  </div>
                )}
                {activeTab === 'guide' && (
                  <div className="space-y-6 pt-4">
                    <div className="p-4 bg-accent/5 border border-accent/20 rounded-xl">
                      <h4 className="text-[11px] font-black uppercase text-gray-900 mb-2 flex items-center gap-2"><CheckCircle2 className="w-3 h-3 text-accent" /> Detection Tips</h4>
                      <p className="text-xs text-gray-600 leading-relaxed">
                        Scroll slowly through your Facebook post. The Vision Engine scans every 2 seconds when it detects movement.
                      </p>
                    </div>
                    <div className="p-4 bg-gray-50 border border-gray-200 rounded-xl">
                      <h4 className="text-[11px] font-black uppercase text-gray-900 mb-2 flex items-center gap-2"><AlertCircle className="w-3 h-3 text-red-500" /> Intent Legend</h4>
                      <ul className="space-y-2 text-[10px] font-medium text-gray-500">
                        <li><span className="text-red-500 font-black">HOT:</span> High purchase intent words</li>
                        <li><span className="text-accent font-black">WARM:</span> Questions/interest shown</li>
                        <li><span className="text-gray-400 font-black">COLD:</span> Engagement but no intent</li>
                      </ul>
                    </div>
                  </div>
                )}
              </div>
            </aside>
          </>
        ) : (
          <div className="flex-1 bg-[#050505] rounded-3xl border border-white/5 p-8 overflow-y-auto custom-scrollbar">
            <div className="max-w-6xl mx-auto">
              <div className="flex items-center justify-between mb-12">
                <div className="flex items-center gap-4">
                  <Brain className="w-10 h-10 text-accent" />
                  <h2 className="text-4xl font-black uppercase tracking-tighter">Buyer <span className="text-accent">Intelligence</span></h2>
                </div>
                <div className="relative">
                   <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                   <input type="text" placeholder="SEARCH DATABASE..." value={intelSearch} onChange={(e) => setIntelSearch(e.target.value)} className="bg-white/5 border border-white/10 rounded-full py-3 pl-12 pr-6 text-[10px] font-black uppercase focus:border-accent outline-none w-80" />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-6 mb-12">
                {[
                  { label: 'Total Leads', value: intelStats.total, icon: Target, color: 'text-accent' },
                  { label: 'Hot Leads', value: intelStats.hot, icon: TrendingUp, color: 'text-red-500' },
                  { label: 'Unique Targets', value: intelStats.unique, icon: Users, color: 'text-blue-400' }
                ].map((stat, i) => (
                  <div key={i} className="bg-surface-header/20 border border-white/5 p-8 rounded-3xl">
                    <stat.icon className={`w-6 h-6 ${stat.color} mb-4`} />
                    <p className="text-4xl font-black mb-1">{stat.value}</p>
                    <p className="text-[10px] font-black uppercase tracking-widest text-gray-500">{stat.label}</p>
                  </div>
                ))}
              </div>

              <div className="bg-white/[0.02] rounded-3xl border border-white/5 divide-y divide-white/5">
                {filteredIntelligence.length === 0 ? (
                  <div className="py-32 text-center opacity-20"><Archive className="w-16 h-16 mx-auto mb-4" /><p className="text-xl font-black uppercase tracking-widest">Master Database Empty</p></div>
                ) : filteredIntelligence.map((item, idx) => (
                  <div key={idx} className="p-8 flex gap-10 items-start hover:bg-white/[0.04] transition-colors">
                    <div className="w-12 h-12 rounded-full bg-accent/10 border border-accent/20 flex items-center justify-center font-black text-accent">{item.name[0]}</div>
                    <div className="flex-1">
                      <div className="flex justify-between items-center mb-4">
                        <h4 className="text-xl font-bold">{item.name}</h4>
                        <span className={`px-2 py-0.5 rounded text-[8px] font-black uppercase border ${item.intent === 'hot' ? 'border-red-500 text-red-500' : 'border-accent text-accent'}`}>{item.intent}</span>
                      </div>
                      <p className="text-sm italic text-gray-500 mb-4">"{item.comment}"</p>
                      <div className="p-4 bg-white/5 rounded-xl border-l-2 border-accent text-xs">{item.finalReply}</div>
                    </div>
                    <button onClick={() => navigator.clipboard.writeText(item.finalReply)} className="p-3 bg-white/5 rounded-xl hover:bg-accent hover:text-black transition-all"><Copy className="w-4 h-4" /></button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>

      <style>{`
        @keyframes scanLine {
          from { transform: translateY(0); }
          to { transform: translateY(400px); }
        }
      `}</style>
    </div>
  );
};

export default App;
