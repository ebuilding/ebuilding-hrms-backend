import Department from "../models/Department.js";
import Employee from "../models/Employee.js";
import { orgFilter, orgStamp } from "../utils/orgScope.js";

// Get all departments using MongoDB aggregation
export const getDepartments = async (req, res) => {
  try {
    const departments = await Department.aggregate([
      { $match: orgFilter(req) },
      { $sort: { name: 1 } },
      {
        $lookup: {
          from: "employees",
          let: { deptId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$department", "$$deptId"] },
                isDeleted: { $ne: true },
              },
            },
            { $count: "count" },
          ],
          as: "empMeta",
        },
      },
      {
        $addFields: {
          employeeCount: { $ifNull: [{ $arrayElemAt: ["$empMeta.count", 0] }, 0] },
        },
      },
      { $project: { empMeta: 0 } },
    ]);

    res.json({ data: departments });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Get departments for public registration (no auth required)
export const getPublicDepartments = async (req, res) => {
  try {
    const match = req.query.organizationId
      ? { organizationId: req.query.organizationId }
      : {};
    const departments = await Department.find(match).select("_id name").sort({ name: 1 }).lean();
    res.json({ data: departments });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Create a department
export const createDepartment = async (req, res) => {
  try {
    const { name, description } = req.body;
    if (!name)
      return res.status(400).json({ error: "Department name is required" });

    const existing = await Department.findOne(orgFilter(req, { name }));
    if (existing)
      return res.status(400).json({ error: "Department already exists" });

    const dept = await Department.create({
      ...orgStamp(req),
      name,
      description,
    });
    return res.status(201).json({ success: true, data: dept });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Update a department
export const updateDepartment = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description } = req.body;

    const department = await Department.findById(id);
    if (!department)
      return res.status(404).json({ error: "Department not found" });

    if (name) {
      const existing = await Department.findOne({ name, _id: { $ne: id } });
      if (existing)
        return res
          .status(400)
          .json({ error: "Department name already exists" });
      department.name = name;
    }

    if (description !== undefined) department.description = description;
    await department.save();

    res.json({ data: department });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Delete a department
export const deleteDepartment = async (req, res) => {
  try {
    const { id } = req.params;
    const department = await Department.findById(id);
    if (!department)
      return res.status(404).json({ error: "Department not found" });

    // Check if employees are assigned to this department
    const employeeCount = await Employee.countDocuments({
      department: id,
      isDeleted: { $ne: true },
    });
    if (employeeCount > 0) {
      return res.status(400).json({
        error: "Cannot delete department with active employees",
      });
    }

    await Department.findByIdAndDelete(id);
    res.json({ message: "Department deleted successfully" });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};
