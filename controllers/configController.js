import Config from "../models/Config.js";
import Employee from "../models/Employee.js";
import { orgFilter, orgStamp } from "../utils/orgScope.js";

// Get config
export const getConfig = async (req, res) => {
  try {
    const { key } = req.params;
    const config = await Config.findOne(orgFilter(req, { key })).lean();
    res.json({ success: true, data: config ? config.value : null });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch config" });
  }
};

// Set config
export const setConfig = async (req, res) => {
  try {
    const { key } = req.params;
    const { value } = req.body;
    const config = await Config.findOneAndUpdate(
      orgFilter(req, { key }),
      { $set: { ...orgStamp(req), key, value } },
      { upsert: true, new: true },
    );

    // If attendanceShiftConfig is updated, synchronize standard employees' shiftHours within this org
    if (key === "attendanceShiftConfig" && value && value.shiftHours) {
      const newShiftHours = Number(value.shiftHours);
      if (!isNaN(newShiftHours) && newShiftHours > 0) {
        await Employee.updateMany(
          orgFilter(req, {
            $or: [
              { customShiftEnabled: { $ne: true } },
              { customShiftEnabled: { $exists: false } },
            ],
          }),
          { shiftHours: newShiftHours },
        );
      }
    }

    res.json({ success: true, data: config });
  } catch (error) {
    res.status(500).json({ error: "Failed to set config" });
  }
};
