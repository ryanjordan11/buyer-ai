import React, { useState } from 'react';
import { Buyer } from '../types';
import { Copy, Edit2, Check, Flame, Sparkles, Snowflake, Send, MessageSquare } from 'lucide-react';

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

  const getIntentBadge = (intent: string) => {
    switch (intent) {
      case 'hot':
        return {
          label: 'HOT LEAD',
          icon: Flame,
          classes: 'bg-red-500/20 text-red-400 border-red-500/40 shadow-[0_0_12px_rgba(239,68,68,0.25)]',
        };
      case 'warm':
        return {
          label: 'WARM INQUIRY',
          icon: Sparkles,
          classes: 'bg-lime-400/20 text-lime-300 border-lime-400/40 shadow-[0_0_12px_rgba(204,255,0,0.2)]',
        };
      default:
        return {
          label: 'INFO QUERY',
          icon: Snowflake,
          classes: 'bg-sky-400/20 text-sky-300 border-sky-400/40',
        };
    }
  };

  const badge = getIntentBadge(buyer.intent);
  const BadgeIcon = badge.icon;

  return (
    <div className="bg-[#141416] border-2 border-white/10 hover:border-lime-400/50 rounded-2xl p-5 sm:p-6 flex flex-col gap-4 transition-all shadow-xl">
      {/* Header with Name & Intent */}
      <div className="flex justify-between items-start gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-2xl bg-lime-400/15 border border-lime-400/30 text-lime-300 flex items-center justify-center font-black text-xl flex-shrink-0 shadow-inner">
            {buyer.name ? buyer.name.charAt(0).toUpperCase() : 'U'}
          </div>
          <div className="min-w-0">
            <h3 className="font-extrabold text-xl sm:text-2xl text-white tracking-tight truncate leading-tight">
              {buyer.name || 'Facebook User'}
            </h3>
            <span className="text-xs sm:text-sm font-semibold text-gray-400">
              Captured at {buyer.timestamp}
            </span>
          </div>
        </div>

        <div className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full border text-xs sm:text-sm font-black uppercase tracking-wider flex-shrink-0 ${badge.classes}`}>
          <BadgeIcon className="w-4 h-4" />
          <span>{badge.label}</span>
        </div>
      </div>

      {/* Buyer's Actual Comment Text - Large and legible */}
      <div className="bg-[#0b0b0d] p-4 sm:p-5 rounded-xl border border-white/10">
        <div className="flex items-center gap-2 mb-2 text-gray-400 text-xs font-bold uppercase tracking-wider">
          <MessageSquare className="w-3.5 h-3.5 text-lime-400" />
          <span>Facebook Comment</span>
        </div>
        <p className="text-base sm:text-lg text-gray-100 font-medium leading-relaxed break-words">
          "{buyer.comment}"
        </p>
      </div>

      {/* AI Suggested Response */}
      <div className="flex flex-col gap-2.5">
        <div className="flex justify-between items-center">
          <span className="text-xs sm:text-sm font-black uppercase tracking-widest text-lime-400 flex items-center gap-1.5">
            <Send className="w-3.5 h-3.5" /> Fast Smart Reply
          </span>
          <button
            onClick={() => setIsEditing(!isEditing)}
            className="text-xs font-bold text-gray-400 hover:text-white px-2.5 py-1 rounded-lg border border-white/10 hover:border-white/30 transition-colors flex items-center gap-1.5"
          >
            <Edit2 className="w-3.5 h-3.5" />
            {isEditing ? 'Cancel Edit' : 'Edit Reply'}
          </button>
        </div>

        {isEditing ? (
          <div className="flex flex-col gap-3">
            <textarea
              value={editedReply}
              onChange={(e) => setEditedReply(e.target.value)}
              rows={3}
              className="w-full bg-black border-2 border-lime-400/50 rounded-xl p-4 text-base sm:text-lg text-white focus:outline-none focus:border-lime-400 resize-none font-sans"
              placeholder="Customize reply..."
            />
            <div className="flex justify-end gap-3">
              <button
                onClick={() => {
                  setEditedReply(buyer.suggestedReply);
                  setIsEditing(false);
                }}
                className="px-4 py-2.5 text-xs sm:text-sm font-bold uppercase tracking-wider text-gray-400 hover:text-white rounded-lg border border-white/10"
              >
                Reset
              </button>
              <button
                onClick={handleSave}
                className="px-5 py-2.5 bg-lime-400 text-black text-xs sm:text-sm font-black uppercase tracking-wider rounded-lg hover:bg-lime-300 transition-colors shadow-md"
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          <div className="flex gap-3 items-stretch">
            <div className="flex-1 bg-lime-400/10 border border-lime-400/20 rounded-xl p-4 text-base sm:text-lg text-gray-100 font-medium leading-snug">
              {editedReply}
            </div>
            <button
              onClick={handleCopy}
              className={`flex flex-col items-center justify-center min-w-[76px] px-4 rounded-xl border-2 transition-all font-black text-xs uppercase tracking-wider gap-1.5 shadow-lg ${
                copied
                  ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300'
                  : 'bg-lime-400 text-black border-lime-400 hover:bg-lime-300 hover:scale-[1.02] active:scale-95'
              }`}
            >
              {copied ? (
                <>
                  <Check className="w-6 h-6" />
                  <span>Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-6 h-6" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default BuyerCard;
