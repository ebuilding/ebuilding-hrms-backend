import Inquiry from "../models/Inquiry.js";

/**
 * POST /api/inquiries (Public — Landing Page Demo/Contact Form)
 */
export const createInquiry = async (req, res) => {
  try {
    const { name, email, phone = "", companyName = "", employeeCount = "1-50", message } =
      req.body;

    if (!name?.trim() || !email?.trim() || !message?.trim()) {
      return res.status(400).json({
        error: "Name, email, and message are required",
      });
    }

    const inquiry = await Inquiry.create({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      companyName: companyName.trim(),
      employeeCount: employeeCount || "1-50",
      message: message.trim(),
      status: "NEW",
      source: "LANDING_PAGE",
    });

    return res.status(201).json({
      success: true,
      message: "Thank you! Our team will reach out to you shortly.",
      data: { _id: inquiry._id },
    });
  } catch (error) {
    console.error("createInquiry error:", error);
    return res.status(500).json({ error: "Failed to submit inquiry" });
  }
};

/**
 * GET /api/super-admin/inquiries
 */
export const getInquiries = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 15));
    const skip = (page - 1) * limit;

    const match = {};
    if (req.query.status && req.query.status !== "ALL") {
      match.status = req.query.status;
    }
    if (req.query.search?.trim()) {
      const rx = new RegExp(req.query.search.trim(), "i");
      match.$or = [{ name: rx }, { email: rx }, { companyName: rx }, { message: rx }];
    }

    const [agg] = await Inquiry.aggregate([
      { $match: match },
      { $sort: { createdAt: -1 } },
      {
        $facet: {
          meta: [{ $count: "total" }],
          items: [{ $skip: skip }, { $limit: limit }],
        },
      },
    ]);

    const total = agg?.meta?.[0]?.total || 0;
    return res.json({
      items: agg?.items || [],
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error) {
    console.error("getInquiries error:", error);
    return res.status(500).json({ error: "Failed to fetch inquiries" });
  }
};

/**
 * PATCH /api/super-admin/inquiries/:id
 */
export const updateInquiry = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body;
    const updates = {};
    if (status && ["NEW", "CONTACTED", "QUALIFIED", "CLOSED"].includes(status)) {
      updates.status = status;
    }
    if (notes !== undefined) {
      updates.notes = String(notes);
    }

    const updated = await Inquiry.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true },
    ).lean();
    if (!updated) return res.status(404).json({ error: "Inquiry not found" });

    return res.json({ success: true, data: updated });
  } catch (error) {
    console.error("updateInquiry error:", error);
    return res.status(500).json({ error: "Failed to update inquiry" });
  }
};
