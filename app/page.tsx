'use client';

import { useEffect, useState, useRef } from 'react';
import { io, Socket } from 'socket.io-client';

let socket: Socket | null = null;

interface Message {
  id: string;
  user: string;
  text?: string;
  image?: string;
  audioUrl?: string; // --- NEW FIELD ---
  timestamp: string;
  originalSize?: number;
  compressedSize?: number;
  compressionRatio?: string;
}

const STORAGE_KEY = 'local_chat_history';

const formatBytes = (bytes: number) => {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

export default function Home() {
  const [username, setUsername] = useState('');
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [compressionQuality, setCompressionQuality] = useState(60);

  // --- NEW: Audio State & Refs ---
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const activeRecordingIdRef = useRef<string | null>(null);

  // This ref acts as our internal memory buffer to store incoming chunks
  // format: { "messageId_1": [chunk1, chunk2], "messageId_2": [chunk1] }
  const audioChunksBufferRef = useRef<{ [key: string]: ArrayBuffer[] }>({});

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedMessages = localStorage.getItem(STORAGE_KEY);
      if (savedMessages) {
        try {
          setMessages(JSON.parse(savedMessages));
        } catch (error) {
          console.error("Failed to parse chat history:", error);
        }
      }
    }
  }, []);

  useEffect(() => {
    if (messages.length > 0) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(messages));
      } catch (e) {
        console.error("Local storage limit reached.", e);
      }
    }
    scrollToBottom();
  }, [messages]);

  useEffect(() => {
    if (isLoggedIn) {
      if (!socket) socket = io();

      const handleNewMessage = (msg: Message) => {
        setMessages((prev) => {
          if (prev.some(m => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
      };

      // --- NEW: Handle Incoming Audio Packets ---
      const handleAudioChunk = (data: { id: string, chunk: ArrayBuffer }) => {
        if (!audioChunksBufferRef.current[data.id]) {
          audioChunksBufferRef.current[data.id] = [];
        }
        audioChunksBufferRef.current[data.id].push(data.chunk);
      };

      // --- NEW: Handle Audio Stream End ---
      const handleAudioEnd = (data: { id: string, user: string, timestamp: string, mimeType: string }) => {
        const chunks = audioChunksBufferRef.current[data.id];
        if (chunks && chunks.length > 0) {
          // Stitch the packets back into a single Blob
          const audioBlob = new Blob(chunks, { type: data.mimeType });
          const audioUrl = URL.createObjectURL(audioBlob);

          setMessages((prev) => [...prev, {
            id: data.id,
            user: data.user,
            audioUrl: audioUrl,
            timestamp: data.timestamp
          }]);

          // Clear the memory buffer for this message
          delete audioChunksBufferRef.current[data.id];
        }
      };

      socket.on('chat message', handleNewMessage);
      socket.on('audio-chunk', handleAudioChunk);
      socket.on('audio-end', handleAudioEnd);

      return () => {
        if (socket) {
          socket.off('chat message', handleNewMessage);
          socket.off('audio-chunk', handleAudioChunk);
          socket.off('audio-end', handleAudioEnd);
        }
      };
    }
  }, [isLoggedIn]);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (username.trim().length > 2) setIsLoggedIn(true);
  };

  // --- NEW: Audio Recording Functions ---
  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;

      const messageId = Date.now().toString() + Math.random().toString(36).substring(2, 9);
      activeRecordingIdRef.current = messageId;

      mediaRecorder.ondataavailable = async (event) => {
        if (event.data.size > 0 && socket) {
          // Convert the Blob chunk to an ArrayBuffer to send over websockets
          const buffer = await event.data.arrayBuffer();
          socket.emit('audio-chunk', { id: messageId, chunk: buffer });
        }
      };

      mediaRecorder.onstop = () => {
        if (socket) {
          socket.emit('audio-end', {
            id: messageId,
            user: username,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            mimeType: mediaRecorder.mimeType
          });
        }
        // Stop all microphone tracks to release hardware
        stream.getTracks().forEach(track => track.stop());
      };

      // Start recording, slicing audio into 500ms packets
      mediaRecorder.start(500);
      setIsRecording(true);

    } catch (err) {
      console.error("Error accessing microphone:", err);
      alert("Microphone access is required to send audio messages.");
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  // --- Image Handling ---
  const compressImage = (file: File, quality: number): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (event) => {
        const img = new Image();
        img.src = event.target?.result as string;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const MAX_WIDTH = 1200;
          let width = img.width;
          let height = img.height;

          if (width > MAX_WIDTH) {
            height = Math.round((height * MAX_WIDTH) / width);
            width = MAX_WIDTH;
          }

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, width, height);

          resolve(canvas.toDataURL('image/jpeg', quality / 100));
        };
      };
      reader.onerror = (error) => reject(error);
    });
  };

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) setSelectedImage(e.target.files[0]);
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!input.trim() && !selectedImage) || !socket) return;

    let base64Image = undefined;
    let originalSize = undefined;
    let compressedSize = undefined;
    let compressionRatio = undefined;

    if (selectedImage) {
      base64Image = await compressImage(selectedImage, compressionQuality);
      originalSize = selectedImage.size;
      const base64Data = base64Image.split(',')[1];
      compressedSize = Math.round((base64Data.length * 3) / 4);
      compressionRatio = Math.max(0, ((originalSize - compressedSize) / originalSize) * 100).toFixed(1);
    }

    const uniqueMessageId = Date.now().toString() + Math.random().toString(36).substring(2, 9);
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    socket.emit('chat message', {
      id: uniqueMessageId,
      user: username,
      text: input,
      image: base64Image,
      timestamp: timestamp,
      originalSize: originalSize,
      compressedSize: compressedSize,
      compressionRatio: compressionRatio
    });

    setInput('');
    setSelectedImage(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  if (!isLoggedIn) {
    return (
        <div className="flex items-center justify-center min-h-screen bg-gray-100 font-sans">
          <div className="bg-white p-8 rounded-2xl shadow-xl w-full max-w-md">
            <h1 className="text-3xl font-bold text-center text-gray-800 mb-2">Join the Chat</h1>
            <form onSubmit={handleLogin} className="flex flex-col gap-4 mt-6">
              <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Display Name"
                  className="border border-gray-300 p-3 rounded-xl focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 text-black transition-all"
                  required minLength={3}
              />
              <button type="submit" className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 rounded-xl transition-colors">
                Enter Room
              </button>
            </form>
          </div>
        </div>
    );
  }

  return (
      <div className="flex flex-col h-screen bg-gray-50 font-sans">
        <header className="bg-white border-b border-gray-200 p-4 shadow-sm z-10 flex justify-between items-center px-6">
          <div>
            <h1 className="text-xl font-bold text-gray-800">Local Dev Chat</h1>
            <p className="text-sm text-green-500 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></span> Online
            </p>
          </div>
          <div className="flex items-center gap-4">
            <button
                onClick={() => { localStorage.removeItem(STORAGE_KEY); setMessages([]); }}
                className="text-xs text-gray-400 hover:text-red-500 transition-colors"
            >
              Clear History
            </button>
            <div className="flex items-center gap-3 bg-gray-100 px-4 py-2 rounded-full text-sm font-medium text-gray-700">
              <div className="w-8 h-8 rounded-full bg-indigo-600 text-white flex items-center justify-center font-bold">
                {username.charAt(0).toUpperCase()}
              </div>
              {username}
            </div>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-4">
          {messages.map((msg) => {
            const isMe = msg.user === username;
            return (
                <div key={msg.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                  {!isMe && <span className="text-xs text-gray-500 ml-1 mb-1">{msg.user}</span>}
                  <div
                      className={`px-4 py-2 rounded-2xl max-w-[75%] shadow-sm overflow-hidden ${
                          isMe ? 'bg-indigo-600 text-white rounded-br-sm' : 'bg-white text-gray-800 border border-gray-100 rounded-bl-sm'
                      }`}
                  >
                    {/* Render Image */}
                    {msg.image && (
                        <div className="flex flex-col mb-2">
                          <img src={msg.image} alt="Uploaded attachment" className="w-full max-w-sm rounded-lg object-contain" />
                          {msg.originalSize && msg.compressedSize && (
                              <div className={`mt-2 text-[10px] px-2 py-1.5 rounded-md flex justify-between items-center gap-4 ${isMe ? 'bg-black/20 text-indigo-50' : 'bg-gray-100 text-gray-500'}`}>
                                <div className="flex gap-2">
                                  <span><span className="opacity-70">Orig:</span> {formatBytes(msg.originalSize)}</span>
                                  <span className="opacity-50">|</span>
                                  <span><span className="opacity-70">New:</span> {formatBytes(msg.compressedSize)}</span>
                                </div>
                                <span className="font-bold text-green-400">-{msg.compressionRatio}%</span>
                              </div>
                          )}
                        </div>
                    )}

                    {/* Render Audio */}
                    {msg.audioUrl && (
                        <audio controls className="max-w-[250px] sm:max-w-xs outline-none">
                          <source src={msg.audioUrl} />
                          Your browser does not support the audio element.
                        </audio>
                    )}

                    {/* Render Text */}
                    {msg.text && <p className="leading-relaxed break-words mt-1">{msg.text}</p>}
                  </div>
                  <span className="text-[10px] text-gray-400 mt-1 mx-1">{msg.timestamp}</span>
                </div>
            );
          })}
          <div ref={messagesEndRef} />
        </div>

        <footer className="bg-white border-t border-gray-200 p-4 flex flex-col gap-2">
          <div className="max-w-5xl mx-auto w-full flex items-center gap-4 text-sm text-gray-600 px-2">
            <div className="flex items-center gap-2">
              <label className="cursor-pointer bg-gray-100 hover:bg-gray-200 px-3 py-1.5 rounded-lg transition-colors border border-gray-200">
                📎 Attach Image
                <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    ref={fileInputRef}
                    onChange={handleImageSelect}
                />
              </label>
              {selectedImage && <span className="text-indigo-600 truncate max-w-[150px]">{selectedImage.name}</span>}
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <label htmlFor="quality">Image Quality: {compressionQuality}%</label>
              <input
                  type="range"
                  id="quality"
                  min="10"
                  max="100"
                  step="10"
                  value={compressionQuality}
                  onChange={(e) => setCompressionQuality(Number(e.target.value))}
                  className="w-24 accent-indigo-600"
              />
            </div>
          </div>

          <form onSubmit={sendMessage} className="max-w-5xl mx-auto w-full flex gap-3">
            <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                className="flex-1 bg-gray-100 border-none p-3 px-5 rounded-full focus:outline-none focus:ring-2 focus:ring-indigo-500 text-gray-800 transition-all"
                placeholder={isRecording ? "Recording audio..." : (selectedImage ? "Add a caption..." : "Type a message...")}
                autoComplete="off"
                disabled={isRecording}
            />

            {/* Audio Recording Controls */}
            {isRecording ? (
                <button
                    type="button"
                    onClick={stopRecording}
                    className="bg-red-500 hover:bg-red-600 transition-colors text-white px-6 py-3 rounded-full font-semibold shadow-sm animate-pulse"
                >
                  Stop ⏹️
                </button>
            ) : (
                <button
                    type="button"
                    onClick={startRecording}
                    className="bg-gray-200 hover:bg-gray-300 transition-colors text-gray-700 px-4 py-3 rounded-full font-semibold shadow-sm"
                    title="Hold to Record Voice"
                >
                  🎤
                </button>
            )}

            <button
                type="submit"
                disabled={(!input.trim() && !selectedImage) || isRecording}
                className="bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-300 disabled:cursor-not-allowed transition-colors text-white px-6 py-3 rounded-full font-semibold shadow-sm"
            >
              Send
            </button>
          </form>
        </footer>
      </div>
  );
}