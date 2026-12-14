const mongoose = require('mongoose');

// NEW IMPLEMENTATION — NODE.JS PROJECT: one counter per collection for the numeric public ids
// (old_id). The counter only ever goes up, so an id is never handed out again after its document
// is deleted (max(old_id)+1 reused the id of the newest session after it was deleted, and the
// deleted session's baskets then showed up in the new one).
const counterSchema = new mongoose.Schema({
  _id: { type: String, required: true }, // collection name
  seq: { type: Number, default: 0 },
}, { versionKey: false });

module.exports = mongoose.model('Counter', counterSchema);
