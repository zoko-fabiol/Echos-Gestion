import React, { useState, useRef, useEffect } from 'react';
import { Bot, X, Send, Sparkles, Mic, MicOff, Volume2, VolumeX, Paperclip, FileText, FileSpreadsheet, AlertCircle, Navigation, CheckCircle2, Loader2 } from 'lucide-react';
import { askGemini, getGeminiTTSAudio, transcribeAudioWithGemini, CopilotProgressStep } from '../services/geminiService';
import { sendNativePush } from '../services/notificationService';
import { useAuth } from '../context/AuthContext';
import { AppLogo } from './AppLogo';
import { isNativeApp, speakNative, stopSpeechNative } from '../utils/capacitorUtils';
import { showToast } from './ui/Toast';
import { logAction } from '../services/logService';
import { parseUploadedDocument } from '../utils/importDocParser';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  imageUrl?: string;
  jsonFileName?: string;
  downloadInfo?: {
    fileName: string;
    action: string;
    args: any;
  };
}

export const AICopilotChat: React.FC = () => {
  const { isLoggedIn, isOnline, currentUser } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      content: 'Bonjour ! Je suis votre assistant IA Echo. Comment puis-je vous aider aujourd\'hui dans la gestion de votre entreprise ? Vous pouvez me parler, m\'envoyer un reçu/facture en photo, ou même glisser-déposer un fichier de sauvegarde JSON pour que je fusionne les données manquantes.',
      timestamp: new Date()
    }
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [liveNavMode, setLiveNavMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('echo_ai_live_nav');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [liveSteps, setLiveSteps] = useState<CopilotProgressStep[]>([]);
  
  // Voice states
  const [isListening, setIsListening] = useState(false);
  const [isMuted, setIsMuted] = useState(false);

  // Vision states
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [imageFileName, setImageFileName] = useState<string | null>(null);

  // Backup states
  const [selectedJsonFile, setSelectedJsonFile] = useState<string | null>(null);
  const [selectedJsonData, setSelectedJsonData] = useState<any | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechFailedFallbackRef = useRef<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);

  // Auto scroll to bottom
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [messages, isOpen]);

  // Clean speech on unmount or close
  useEffect(() => {
    return () => {
      if (currentAudioRef.current) {
        currentAudioRef.current.pause();
        currentAudioRef.current = null;
      }
      if (isNativeApp()) {
        stopSpeechNative();
      } else if (window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
      if (recognitionRef.current) {
        recognitionRef.current.abort();
      }
    };
  }, []);

  // Initialize Speech Recognition
  useEffect(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.lang = 'fr-FR';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        if (transcript) {
          setInput(prev => (prev ? prev + ' ' + transcript : transcript));
        }
      };

      recognition.onerror = (event: any) => {
        console.error('[IA Copilot] Erreur de reconnaissance vocale :', event.error);
        setIsListening(false);
        if (event?.error === 'network' || event?.error === 'service-not-allowed' || event?.error === 'language-not-supported') {
          speechFailedFallbackRef.current = true;
          startMediaRecorderFallback();
        }
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
    }
  }, []);

  const isChatbotEnabled = currentUser?.permissions?.chatbotEnabled !== false;
  if (!isLoggedIn || !isOnline || !isChatbotEnabled) return null;

  // Clean markdown formatting from AI response text before display
  const cleanMarkdown = (text: string): string =>
    text
      .replace(/\*\*(.+?)\*\*/g, '$1')   // gras → texte nu
      .replace(/\*(.+?)\*/g, '$1')        // italique → texte nu
      .replace(/^#{1,6}\s*/gm, '')        // titres ## → rien
      .replace(/^\s*[-–—]{2,}\s*$/gm, '') // séparateurs --- → rien
      .replace(/\|/g, ' ')                // colonnes de tableaux
      .replace(/`([^`]+)`/g, '$1')        // code inline
      .replace(/^\s*>\s*/gm, '')          // citations blockquote
      .replace(/\[(.*?)\]\(.*?\)/g, '$1') // liens markdown [texte](url)
      .replace(/^\s*[\*\-]\s/gm, '• ')   // listes → puces simples
      .replace(/[ \t]+/g, ' ')            // espaces multiples
      .replace(/\n{3,}/g, '\n\n')         // trop de lignes vides → max 2
      .trim();


  // Speak function
  const speak = async (text: string, force: boolean = false) => {
    if (isMuted && !force) return;

    // Strip code blocks before reading: skip ```lang ... ``` and `inline code`
    const textWithoutCode = text
      .replace(/```[\s\S]*?```/g, " ") // Blocs de code multi-lignes
      .replace(/`[^`\n]+`/g, " ");     // Code inline entre backticks

    const cleanText = textWithoutCode
      .replace(/[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF]/g, "") // Emojis
      .replace(/\*\*/g, "") // Gras
      .replace(/\*/g, "")  // Italique
      .replace(/\|/g, " ") // Barres de tableau
      .replace(/#/g, "")   // Titres markdown
      .replace(/^\s*-\s*/gm, "") // Puces de liste
      .replace(/[\n\r]+/g, " ") // Retours à la ligne pour diction fluide
      .replace(/\s+/g, " ") // Espaces multiples
      .trim();

    if (!cleanText) return;

    // Pause and clean any currently playing audio
    if (currentAudioRef.current) {
      currentAudioRef.current.pause();
      currentAudioRef.current = null;
    }
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    if (isNativeApp()) {
      stopSpeechNative();
    }

    try {
      // 1. Try Google AI Studio (Gemini) TTS
      const audioUrl = await getGeminiTTSAudio(cleanText);
      const audio = new Audio(audioUrl);
      currentAudioRef.current = audio;
      await audio.play();
    } catch (error: any) {
      console.warn("[IA Copilot] AI Studio TTS failed. Falling back to local synthesizer.", error);
      
      // 2. Local Fallback (Capacitor / native or Web Speech API)
      if (isNativeApp()) {
        speakNative(cleanText);
        return;
      }

      if (!window.speechSynthesis) return;
      const utterance = new SpeechSynthesisUtterance(cleanText);
      utterance.lang = 'fr-FR';
      
      const voices = window.speechSynthesis.getVoices();
      const premiumFrenchVoice = 
        voices.find(v => v.lang.startsWith('fr') && v.name.toLowerCase().includes('google')) ||
        voices.find(v => v.lang.startsWith('fr') && v.name.toLowerCase().includes('natural')) ||
        voices.find(v => v.lang.startsWith('fr') && !v.name.toLowerCase().includes('hortense')) ||
        voices.find(v => v.lang.startsWith('fr'));

      if (premiumFrenchVoice) {
        utterance.voice = premiumFrenchVoice;
      }

      window.speechSynthesis.speak(utterance);
    }
  };

  const startMediaRecorderFallback = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast("Microphone non supporté sur cet appareil.", 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
      const recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        setIsListening(false);
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 100) return;
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const res = String(reader.result || '');
              resolve(res.includes(',') ? res.split(',')[1] : res);
            };
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          const transcript = await transcribeAudioWithGemini(base64, blob.type || 'audio/webm');
          if (transcript) {
            setInput(prev => (prev ? `${prev} ${transcript}` : transcript));
          }
        } catch (err: any) {
          console.error('[IA Copilot] Erreur transcription audio Gemini :', err);
          showToast('Impossible de transcrire l\'audio.', 'error');
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsListening(true);
    } catch (err) {
      console.error('[IA Copilot] Accès micro refusé :', err);
      setIsListening(false);
      showToast("Accès au microphone refusé.", 'error');
    }
  };

  const handleVoiceToggle = () => {
    if (isListening) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop();
        return;
      }
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
      return;
    }

    if (currentAudioRef.current) {
      currentAudioRef.current.pause();
      currentAudioRef.current = null;
    }
    if (isNativeApp()) {
      stopSpeechNative();
    } else if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }

    if (!recognitionRef.current || speechFailedFallbackRef.current) {
      startMediaRecorderFallback();
      return;
    }

    try {
      recognitionRef.current.start();
    } catch (err) {
      console.error(err);
      startMediaRecorderFallback();
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const nameLower = file.name.toLowerCase();

    if (nameLower.endsWith('.json') || nameLower.endsWith('.xlsx') || nameLower.endsWith('.xls') || nameLower.endsWith('.pdf')) {
      // Clear image state
      setSelectedImage(null);
      setImageFileName(null);

      try {
        const { backupData, summary } = await parseUploadedDocument(file);
        (window as any).tempUploadedBackupData = backupData;
        
        setSelectedJsonFile(file.name);
        setSelectedJsonData(summary);
        showToast(`Document "${file.name}" importé et prêt pour la restauration !`, 'success');
      } catch (err) {
        console.error(err);
        showToast("Erreur lors de l'analyse du document.", 'error');
      }
    } else {
      // Clear JSON state
      setSelectedJsonFile(null);
      setSelectedJsonData(null);
      (window as any).tempUploadedBackupData = null;

      setImageFileName(file.name);
      const reader = new FileReader();
      reader.onloadend = () => {
        setSelectedImage(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!input.trim() && !selectedImage && !selectedJsonFile) || loading) return;

    let userText = input.trim();
    const currentImg = selectedImage;
    const currentJsonFile = selectedJsonFile;

    // Reset states immediately
    setInput('');
    setSelectedImage(null);
    setImageFileName(null);
    setSelectedJsonFile(null);
    setSelectedJsonData(null);
    
    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
    }

    // Embed JSON metadata if file was attached
    const historyText = userText;
    if (currentJsonFile && selectedJsonData) {
      userText = (userText || "Importe cette sauvegarde.") + 
        `\n\n[Fichier de sauvegarde/document "${currentJsonFile}" importé localement en mémoire. Contenu détecté (nombre d'éléments par table) : ${JSON.stringify(selectedJsonData)}]`;
    }

    // Add user message to state
    const newMessages: Message[] = [
      ...messages,
      { 
        role: 'user', 
        content: historyText || (currentJsonFile ? `Sauvegarde ${currentJsonFile}` : "Image envoyée"), 
        timestamp: new Date(),
        imageUrl: currentImg || undefined,
        jsonFileName: currentJsonFile || undefined
      }
    ];
    setMessages(newMessages);
    setLoading(true);

    // Record user command to AI in action logs for audit
    const promptSummary = historyText || (currentJsonFile ? `Fichier de sauvegarde ${currentJsonFile}` : "Analyse d'image");
    logAction('ai_command', 'copilot', `Instruction IA : "${promptSummary.length > 120 ? promptSummary.slice(0, 120) + '...' : promptSummary}"`);

    try {
      const history = newMessages.slice(0, -1).map(msg => ({
        role: msg.role,
        content: msg.content
      }));

      setLiveSteps([]);
      // Send Base64 image payload as 3rd parameter + live screen navigation options
      const reply = await askGemini(userText, history, currentImg, {
        liveNavigation: liveNavMode,
        onProgress: (step) => {
          setLiveSteps(prev => {
            const idx = prev.findIndex(s => s.id === step.id);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = step;
              return next;
            }
            return [...prev, step];
          });
        }
      });
      
      let downloadInfo = undefined;
      if (reply.actionTriggered && reply.actionTriggered.name === 'triggerExport') {
        const { reportType, format = 'pdf', year, month } = reply.actionTriggered.args;
        
        let reportLabel = 'Rapport';
        if (reportType === 'attendance') reportLabel = 'Fiche_Presence';
        else if (reportType === 'personnel') reportLabel = 'Liste_Personnel';
        else if (reportType === 'inventory') reportLabel = 'Inventaire_Stock';
        else if (reportType === 'expenses') reportLabel = 'Rapport_Depenses';
        else if (reportType === 'salesHistory') reportLabel = 'Historique_Ventes';
        else if (reportType === 'production') reportLabel = 'Rapport_Production';
        else if (reportType === 'rawMaterials') reportLabel = 'Matieres_Premieres';

        const monthNames = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
        const monthLabel = month !== undefined ? `_${monthNames[month - 1] || month}` : '';
        const yearLabel = year ? `_${year}` : '';

        downloadInfo = {
          fileName: `${reportLabel}${monthLabel}${yearLabel}.${format === 'excel' ? 'xlsx' : 'pdf'}`,
          action: reply.actionTriggered.name,
          args: reply.actionTriggered.args
        };
      } else if (reply.actionTriggered && reply.actionTriggered.name === 'generateCustomReportPDF') {
        const { title } = reply.actionTriggered.args;
        downloadInfo = {
          fileName: `${title.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.pdf`,
          action: reply.actionTriggered.name,
          args: reply.actionTriggered.args
        };
      }

      setMessages(prev => [
        ...prev,
        { 
          role: 'assistant', 
          content: reply.content, 
          timestamp: new Date(),
          downloadInfo: downloadInfo
        }
      ]);

      sendNativePush(
        'Copilote IA Echo',
        cleanMarkdown(reply.content).slice(0, 140),
        { onlyWhenBackground: true }
      );
      
      speak(reply.content);
    } catch (err: any) {
      const errorMsg = `Une erreur est survenue : ${err.message || 'Impossible de contacter l\'assistant.'}`;
      setMessages(prev => [
        ...prev,
        { role: 'assistant', content: errorMsg, timestamp: new Date() }
      ]);
      speak(errorMsg);
    } finally {
      setLoading(false);
      setLiveSteps([]);
    }
  };

  const toggleLiveNav = () => {
    setLiveNavMode(prev => {
      const next = !prev;
      try {
        localStorage.setItem('echo_ai_live_nav', String(next));
      } catch {
        // ignore storage errors
      }
      showToast(
        next
          ? 'Mode Action en direct activé : vous voyez les pages et actions exécutées à l\'écran.'
          : 'Mode Action en direct désactivé : exécution silencieuse.',
        'info'
      );
      return next;
    });
  };

  const toggleMute = () => {
    if (isMuted) {
      setIsMuted(false);
      const lastAssistantMessage = [...messages].reverse().find(m => m.role === 'assistant');
      if (lastAssistantMessage) {
        speak(lastAssistantMessage.content);
      }
    } else {
      setIsMuted(true);
      if (currentAudioRef.current) {
        currentAudioRef.current.pause();
        currentAudioRef.current = null;
      }
      if (isNativeApp()) {
        stopSpeechNative();
      } else if (window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    }
  };

  const handleClose = () => {
    setIsOpen(false);
    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
    }
    if (currentAudioRef.current) {
      currentAudioRef.current.pause();
      currentAudioRef.current = null;
    }
    if (isNativeApp()) {
      stopSpeechNative();
    } else if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  };

  // Écouteur bouton retour Android pour fermer le chat s'il est ouvert
  useEffect(() => {
    if (!isOpen) return;
    const handleAndroidBack = (e: Event) => {
      e.preventDefault();
      handleClose();
    };
    window.addEventListener('android-back-button', handleAndroidBack);
    return () => window.removeEventListener('android-back-button', handleAndroidBack);
  }, [isOpen]);

  const activeLiveStep = [...liveSteps].reverse().find(s => s.status === 'running') || liveSteps[liveSteps.length - 1];

  return (
    <>
      {loading && liveNavMode && activeLiveStep && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-4 py-2 rounded-full bg-slate-900/95 dark:bg-slate-800/95 text-white shadow-xl border border-white/10 backdrop-blur-md animate-fade-scale max-w-[90vw]">
          {activeLiveStep.status === 'running' ? (
            <Loader2 className="w-4 h-4 text-emerald-400 animate-spin flex-shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          )}
          <span className="text-xs font-semibold truncate">
            Copilote en direct : {activeLiveStep.label}
          </span>
        </div>
      )}
    <div className="fixed bottom-20 right-4 sm:bottom-24 sm:right-6 lg:bottom-6 lg:right-6 z-40 font-sans">
      {/* Floating Action Button */}
      {!isOpen && (
        <button
          onClick={() => setIsOpen(true)}
          className="w-12 h-12 sm:w-14 sm:h-14 bg-brand hover:scale-105 active:scale-95 text-white rounded-full flex items-center justify-center shadow-lg shadow-brand/25 transition-all duration-200 group relative border border-white/10 overflow-hidden cursor-pointer"
        >
          <AppLogo size={56} className="bg-transparent shadow-none border-none p-2" fallback={
            <Bot className="w-6 h-6 sm:w-7 sm:h-7 group-hover:rotate-12 transition-transform duration-300" />
          } />
          <span className="absolute -top-1 -right-1 flex h-3.5 w-3.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-brand/60 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-brand"></span>
          </span>
        </button>
      )}

      {/* Chat Window Panel */}
      {isOpen && (
        <div className="w-[calc(100vw-16px)] sm:w-[400px] max-w-[420px] h-[78vh] sm:h-[550px] max-h-[600px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl flex flex-col overflow-hidden animate-fade-scale">
          {/* Header */}
          <div className="p-3 sm:p-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between flex-shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <AppLogo size={36} fallback={
                <div className="w-9 h-9 bg-brand rounded-full flex items-center justify-center text-white shadow-sm">
                  <Sparkles className="w-4.5 h-4.5" />
                </div>
              } />
              <div className="min-w-0">
                <h3 className="font-bold text-slate-800 dark:text-white text-xs sm:text-sm truncate">Copilote IA</h3>
                <span className="text-4xs sm:text-3xs text-emerald-500 dark:text-emerald-400 flex items-center gap-1 font-semibold truncate">
                  <span className="w-1.5 h-1.5 bg-emerald-500 dark:bg-emerald-400 rounded-full animate-ping flex-shrink-0"></span>
                  {isListening ? 'Écoute vocale active' : 'Copilote connecté'}
                </span>
              </div>
            </div>
            
            <div className="flex items-center gap-1 flex-shrink-0">
              <button
                type="button"
                onClick={toggleLiveNav}
                className={`px-2 py-1 rounded-xl text-[10px] sm:text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                  liveNavMode
                    ? 'bg-brand/10 text-brand border border-brand/25'
                    : 'text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
                title={liveNavMode ? "Mode Action en direct activé (cliquez pour exécuter en arrière-plan)" : "Activer le mode Action en direct sur l'écran"}
              >
                <Navigation className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">En direct</span>
              </button>

              <button
                onClick={toggleMute}
                className="p-1.5 sm:p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                title={isMuted ? "Réactiver le son" : "Couper le son"}
              >
                {isMuted ? <VolumeX className="w-4 h-4 sm:w-4.5 sm:h-4.5" /> : <Volume2 className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-brand" />}
              </button>
              
              <button
                onClick={handleClose}
                className="p-1.5 sm:p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
              </button>
            </div>
          </div>

          {/* Message List */}
          <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 sm:space-y-4 bg-slate-50/50 dark:bg-slate-900/35 scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-slate-800">
            {messages.map((msg, index) => {
              const isAssistant = msg.role === 'assistant';
              return (
                <div
                  key={index}
                  className={`flex items-start gap-2 sm:gap-3 max-w-[92%] sm:max-w-[88%] ${
                    isAssistant ? 'mr-auto' : 'ml-auto flex-row-reverse'
                  }`}
                >
                  {isAssistant && (
                    <AppLogo size={28} fallback={
                      <div className="w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-850 flex items-center justify-center border border-slate-200 dark:border-slate-700 flex-shrink-0">
                        <Bot className="w-3.5 h-3.5 text-slate-500" />
                      </div>
                    } />
                  )}
                  <div
                    className={`flex-1 min-w-0 p-2.5 sm:p-3 rounded-2xl text-xs sm:text-sm break-words overflow-hidden ${
                      isAssistant
                        ? 'bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-800/80 shadow-sm'
                        : 'bg-brand text-white shadow-md shadow-brand/10'
                    }`}
                  >
                    {/* User-sent image preview inside chat history */}
                    {msg.imageUrl && (
                      <div className="mb-2 max-w-[180px] sm:max-w-[200px] overflow-hidden rounded-lg border dark:border-slate-800 shadow-sm">
                        <img src={msg.imageUrl} alt="Attachement" className="w-full h-auto object-contain max-h-[120px] sm:max-h-[140px]" />
                      </div>
                    )}

                    {/* User-sent JSON file card preview */}
                    {msg.jsonFileName && (
                      <div className="mb-2 flex items-center gap-2 p-1.5 sm:p-2 rounded-xl bg-white/10 border border-white/20 text-white">
                        <FileText className="w-4 h-4 flex-shrink-0" />
                        <span className="text-3xs sm:text-xs font-semibold truncate max-w-[140px] sm:max-w-[180px]">
                          {msg.jsonFileName}
                        </span>
                      </div>
                    )}
                    
                    <p className="leading-relaxed whitespace-pre-wrap break-words overflow-wrap-anywhere text-xs sm:text-sm">
                      {isAssistant && msg.content.startsWith('Une erreur est survenue') ? (
                        <span className="flex items-start gap-1.5 text-rose-600 dark:text-rose-400 font-medium">
                          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                          <span>{cleanMarkdown(msg.content)}</span>
                        </span>
                      ) : (
                        isAssistant ? cleanMarkdown(msg.content) : msg.content
                      )}
                    </p>

                    {/* Interactive download card for generated PDFs or Excel sheets */}
                    {msg.downloadInfo && (
                      <button
                        type="button"
                        onClick={() => {
                          window.dispatchEvent(new CustomEvent('ai-action', {
                            detail: {
                              action: msg.downloadInfo!.action,
                              args: msg.downloadInfo!.args
                            }
                          }));
                        }}
                        className="mt-2.5 flex items-center gap-2.5 p-2 sm:p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-250 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-all text-left w-full shadow-sm group cursor-pointer"
                      >
                        <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
                          msg.downloadInfo.fileName.endsWith('xlsx') 
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' 
                            : 'bg-red-500/10 text-red-600 dark:text-red-400'
                        }`}>
                          {msg.downloadInfo.fileName.endsWith('xlsx') ? (
                            <FileSpreadsheet className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
                          ) : (
                            <FileText className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="truncate font-semibold text-3xs sm:text-xs text-slate-700 dark:text-slate-200 group-hover:text-brand dark:group-hover:text-brand transition-colors">
                            {msg.downloadInfo.fileName}
                          </p>
                          <span className="text-[8px] sm:text-[9px] text-slate-400 dark:text-slate-500 font-bold uppercase tracking-wider">
                            Télécharger
                          </span>
                        </div>
                      </button>
                    )}
                    
                    <div className="flex items-center justify-between mt-1.5 gap-4">
                      {isAssistant ? (
                        <button
                          type="button"
                          onClick={() => speak(msg.content, true)}
                          className="text-slate-400 hover:text-brand dark:hover:text-brand transition-colors p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          title="Réécouter ce message"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <div />
                      )}
                      <span className="block text-[9px] sm:text-[10px] text-slate-400 dark:text-slate-500">
                        {msg.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Thinking Indicator & Live Execution Steps */}
            {loading && (
              <div className="flex gap-2 sm:gap-3 max-w-[90%] mr-auto items-start">
                <AppLogo size={28} fallback={
                  <div className="w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-850 flex items-center justify-center border border-slate-200 dark:border-slate-700 flex-shrink-0">
                    <Bot className="w-3.5 h-3.5 text-slate-500" />
                  </div>
                } />
                <div className="bg-white dark:bg-slate-950 p-2.5 sm:p-3 rounded-2xl text-xs sm:text-sm text-slate-500 dark:text-slate-300 border border-slate-200 dark:border-slate-800/80 shadow-sm flex flex-col gap-1.5">
                  {liveSteps.length > 0 ? (
                    liveSteps.map(step => (
                      <div key={step.id} className="flex items-center gap-2 text-xs">
                        {step.status === 'running' ? (
                          <Loader2 className="w-3.5 h-3.5 text-brand animate-spin flex-shrink-0" />
                        ) : step.status === 'error' ? (
                          <AlertCircle className="w-3.5 h-3.5 text-rose-500 flex-shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
                        )}
                        <span className={step.status === 'running' ? 'font-semibold text-slate-700 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'}>
                          {step.label}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 bg-slate-400 dark:bg-slate-600 rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></span>
                      <span className="w-2 h-2 bg-slate-400 dark:bg-slate-600 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></span>
                      <span className="w-2 h-2 bg-slate-400 dark:bg-slate-600 rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></span>
                    </div>
                  )}
                </div>
              </div>
            )}
            
            <div ref={messagesEndRef} />
          </div>

          {/* Selected Image Preview Bar */}
          {selectedImage && (
            <div className="px-3 sm:px-4 py-2 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 animate-fade-scale flex-shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <img src={selectedImage} alt="Preview" className="w-8 h-8 object-cover rounded-lg border dark:border-slate-800 flex-shrink-0" />
                <span className="text-3xs sm:text-xs text-slate-500 dark:text-slate-400 truncate max-w-[150px] sm:max-w-[200px] font-semibold">
                  {imageFileName || 'Image en attente...'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => { setSelectedImage(null); setImageFileName(null); }}
                className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
                title="Supprimer la sélection"
              >
                <X className="w-4 h-4 stroke-[2.5]" />
              </button>
            </div>
          )}

          {/* Selected JSON file preview bar */}
          {selectedJsonFile && (
            <div className="px-3 sm:px-4 py-2 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 animate-fade-scale flex-shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center flex-shrink-0">
                  <FileText className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-3xs sm:text-xs font-semibold text-slate-700 dark:text-slate-250 truncate">
                    {selectedJsonFile}
                  </p>
                  <span className="text-[8px] sm:text-[9px] text-slate-450 dark:text-slate-500 font-bold uppercase tracking-wider block">
                    Document / Sauvegarde en attente...
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedJsonFile(null);
                  setSelectedJsonData(null);
                  (window as any).tempUploadedBackupData = null;
                }}
                className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
                title="Supprimer le fichier"
              >
                <X className="w-4 h-4 stroke-[2.5]" />
              </button>
            </div>
          )}

          {/* Form Input */}
          <form onSubmit={handleSend} className="p-2 sm:p-3 bg-white dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex gap-1.5 sm:gap-2 items-center flex-shrink-0">
            <input 
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              accept="image/*,.json,.xlsx,.xls,.pdf"
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="p-2 sm:p-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white rounded-xl transition-all cursor-pointer"
              title="Joindre un fichier (PDF, Excel, JSON ou Image)"
            >
              <Paperclip className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
            </button>

            <button
              type="button"
              onClick={handleVoiceToggle}
              className={`p-2 sm:p-2.5 rounded-xl border transition-all cursor-pointer ${
                isListening 
                  ? 'bg-red-500/10 border-red-500 text-red-500 animate-pulse scale-105' 
                  : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
              }`}
              title={isListening ? "Arrêter d'écouter" : "Parler"}
            >
              {isListening ? <MicOff className="w-4 h-4 sm:w-4.5 sm:h-4.5" /> : <Mic className="w-4 h-4 sm:w-4.5 sm:h-4.5" />}
            </button>

            <input
              type="text"
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder={isListening ? "Écoute en cours..." : "Posez une question..."}
              className="flex-1 min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-white rounded-xl px-2.5 sm:px-4 py-2 sm:py-2.5 text-xs sm:text-sm focus:outline-none focus:border-brand placeholder-slate-400 dark:placeholder-slate-500"
            />
            
            <button
              type="submit"
              disabled={(!input.trim() && !selectedImage && !selectedJsonFile) || loading}
              className="p-2 sm:p-2.5 bg-brand text-white rounded-xl hover:scale-105 active:scale-95 disabled:scale-100 disabled:opacity-50 transition-all shadow-sm cursor-pointer flex-shrink-0"
            >
              <Send className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
            </button>
          </form>
        </div>
      )}
    </div>
    </>
  );
};
