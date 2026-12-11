import { metadata } from '../utils/app-error.js';
import { validateChat, validateDirectory } from '../validators/storefront-support.validator.js';

export function storefrontSupportController({ directory, chat, aiAvailable }) {
  function send(req, res, data) {
    res.json({ data, meta: metadata(req) });
  }

  return {
    publicDirectory: async (req, res) => send(req, res, { ...await directory.readPublic(), aiAvailable }),
    adminDirectory: async (req, res) => send(req, res, await directory.readAdmin()),
    saveDirectory: async (req, res) => send(req, res, await directory.save(validateDirectory(req.body), req.auth.userId)),
    chat: async (req, res) => send(req, res, await chat(validateChat(req.body)))
  };
}
