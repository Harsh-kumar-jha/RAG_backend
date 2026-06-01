import { Router } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { documentController } from "./document.controller";
import { config } from "../../shared/config";

const router: Router = Router();

// Ensure upload directory exists
const uploadDir = path.resolve(config.upload.uploadDir);
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const unique = `${ Date.now() }-${ Math.random().toString(36).slice(2) }`;
    const safeOriginal = file.originalname.replace(/[^\w.\-()+ ]+/g, "_");
    cb(null, `${ unique }-${ safeOriginal }`);
  },
});

const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "text/markdown",
  "text/csv",
];

const ALLOWED_EXTENSIONS = [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".txt", ".md", ".csv"];

const upload = multer({
  storage,
  limits: { fileSize: config.upload.maxFileSizeMb * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_MIME_TYPES.includes(file.mimetype) || ALLOWED_EXTENSIONS.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${ file.mimetype }. Allowed: PDF, DOC, DOCX, XLS, XLSX, TXT, CSV, MD`));
    }
  },
});

router.post("/upload", upload.single("file"), documentController.upload.bind(documentController));
router.post("/upload/bulk", upload.array("files", 50), documentController.uploadBulk.bind(documentController));
router.get("/", documentController.list.bind(documentController));
router.get("/stats", documentController.stats.bind(documentController));
router.get("/:id/versions", documentController.versions.bind(documentController));
router.get("/:id/latest", documentController.latestVersion.bind(documentController));
router.post("/:id/restore", documentController.restoreVersion.bind(documentController));
router.get("/:id", documentController.getOne.bind(documentController));
router.post("/:id/reindex", documentController.reIndex.bind(documentController));
router.delete("/:id", documentController.remove.bind(documentController));

export default router;
