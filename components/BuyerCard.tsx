import React, { useState } from 'react';
import { Buyer } from '../types';
import { Copy, Edit2, Check, Flame, Thermometer, Snowflake } from 'lucide-react';

interface BuyerCardProps {
  buyer: Buyer;
  onSaveReply: (id: string, reply: string) => void;
  onCopyReply: (buyer: Buyer, finalReply: string) => void;
}

const BuyerCard: React.FC<BuyerCardProps> = ({ buyer, onSaveReply, onCopyReply }) => {
  const [isEditing, setIsEditing] = useState(false);
  const [editedReply, setEditedReply] = useState(buyer.suggestedReply);
  const [copied, setCopied] = useState(false);

  const handleSave = () => {
    onSaveReply(buyer.id, editedReply);
    setIsEditing(false);
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(editedReply);
    setCopied(true);
    onCopyReply(buyer, editedReply);
    setTimeout(() => setCopied(false), 2000);
  };

  const getIntentColor = (intent: string) => {
    switch (intent) {
      case 'hot': return 'text-red-500 bg-red-500/10 border-red-500/20';
      case 'warm': return 'text-accent bg-accent/10 border-accent/20';
      case 'cold': return 'text-blue-400 bg-blue-400/10 border-blue-400/20';
      default: return 'text-gray-400 bg-gray-400/10 border-gray-400/20';
    }
  };

  const IntentIcon = buyer.intent === 'hot' ? Flame : buyer.intent === 'warm' ? Thermometer : Snowflake;

  return (
    <div className="bg-surface-card border border-white/5 rounded-2xl p-4 flex flex-col gap-3 transition-all hover:border-white/10">
      <div className="flex justify-between items-start">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-accent/20 text-accent flex items-center justify-center font-bold text-base">
            {buyer.name.charAt(0).toUpperCase()}
          </div>
          <div>
            <h3 className="font-bold text-lg text-white">{buyer.name}</h3>
            <span className="text-xs text-gray-400">{buyer.timestamp}</span>
          </div>
        </div>
        <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-black uppercase tracking-widest ${getIntentColor(buyer.intent)}`}>
          <IntentIcon className="w-4 h-4" />
          {buyer.intent}
        </div>
      </div>

      <div className="bg-black/50 p-4 rounded-xl border border-white/5">
        <p className="text-base text-gray-200 italic">"{buyer.comment}"</p>
      </div>

      <div className="flex flex-col gap-2 mt-2">
        <div className="flex justify-between items-center">
          <span className="text-xs font-black uppercase tracking-widest text-gray-400">Suggested Reply</span>
          <button 
            onClick={() => setIsEditing(!isEditing)} 
            className="text-gray-400 hover:text-white transition-colors p-1"
          >
            <Edit2 className="w-4 h-4" />
          </button>
        </div>
        
        {isEditing ? (
          <div className="flex flex-col gap-3">
            <textarea
              value={editedReply}
              onChange={(e) => setEditedReply(e.target.value)}
              className="w-full bg-black border border-accent/30 rounded-xl p-4 text-base text-white focus:outline-none focus:border-accent resize-none h-32"
            />
            <div className="flex justify-end gap-3">
              <button 
                onClick={() => {
                  setEditedReply(buyer.suggestedReply);
                  setIsEditing(false);
                }}
                className="px-4 py-2 text-xs font-bold uppercase tracking-widest text-gray-400 hover:text-white"
              >
                Cancel
              </button>
              <button 
                onClick={handleSave}
                className="px-4 py-2 bg-accent text-black text-xs font-bold uppercase tracking-widest rounded-lg hover:bg-[#b8e600]"
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          <div className="flex gap-3 items-stretch">
            <div className="flex-1 bg-accent/5 border border-accent/10 rounded-xl p-4 text-base text-gray-100">
              {editedReply}
            </div>
            <button 
              onClick={handleCopy}
              className={`flex flex-col items-center justify-center w-14 rounded-xl border transition-all ${
                copied 
                  ? 'bg-green-500/20 border-green-500/30 text-green-400' 
                  : 'bg-white/5 border-white/10 text-gray-400 hover:bg-white/10 hover:text-white'
              }`}
            >
              {copied ? <Check className="w-5 h-5" /> : <Copy className="w-5 h-5" />}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default BuyerCard;
