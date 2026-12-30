import { handleChat } from "../lib/proxy.js";

// Body dibaca manual supaya lampiran base64 besar tidak ditolak parser bawaan.
export const config = { api: { bodyParser: false } };

export default function handler(req, res) {
  return handleChat(req, res);
}
