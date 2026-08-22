
export interface Buyer {
  id: string; // User ID on Facebook (can be derived from profile URL)
  name: string;
  comment: string;
  intent: 'hot' | 'warm' | 'cold';
  suggestedReply: string; // The currently suggested/edited reply for this specific comment instance.
  timestamp: string; // Timestamp of the comment
}

export interface ArchivedBuyerInteraction {
  buyerId: string; // The ID of the buyer
  name: string;
  comment: string;
  intent: 'hot' | 'warm' | 'cold';
  initialSuggestedReply: string; // The AI's initial suggestion for this comment
  finalReply: string; // The reply the user chose to copy/save (could be initial or edited)
  commentTimestamp: string; // When the comment was made
  archivedAt: string; // When this interaction was saved/archived by the user
}
