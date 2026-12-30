import { handleHealth } from "../lib/proxy.js";

export default function handler(req, res) {
  return handleHealth(req, res);
}
