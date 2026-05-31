import { Router } from "express";
import { chatController } from "./chat.controller";

const router: Router = Router();

router.post("/sessions", chatController.createSession.bind(chatController));
router.get("/sessions", chatController.getSessions.bind(chatController));
router.get("/sessions/:id", chatController.getSession.bind(chatController));
router.get("/sessions/:id/messages", chatController.getMessages.bind(chatController));
router.delete("/sessions/:id", chatController.deleteSession.bind(chatController));

// SSE streaming endpoint
router.post("/sessions/:id/stream", chatController.streamAdvisory.bind(chatController));

export default router;
