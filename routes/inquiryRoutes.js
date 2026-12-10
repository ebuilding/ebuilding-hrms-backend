import express from "express";
import { createInquiry } from "../controllers/inquiryController.js";

const router = express.Router();

// Public landing page inquiry submission
router.post("/", createInquiry);

export default router;
