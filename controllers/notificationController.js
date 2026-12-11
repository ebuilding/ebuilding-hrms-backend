import Notification from "../models/Notification.js";

export const getNotifications = async (req, res) => {
  try {
    const userId = req.session?.userId;
    if (!userId) return res.status(401).json({ error: "Unauthorized" });

    const limit = Math.min(Number(req.query.limit) || 30, 50);
    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ userId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate("actorId", "name email")
        .lean(),
      Notification.countDocuments({ userId, isRead: false }),
    ]);

    return res.json({ notifications, unreadCount });
  } catch (error) {
    console.error("getNotifications error:", error);
    return res.status(500).json({ error: "Failed to fetch notifications" });
  }
};

export const markNotificationRead = async (req, res) => {
  try {
    const userId = req.session?.userId;
    const { id } = req.params;
    await Notification.updateOne(
      { _id: id, userId },
      { $set: { isRead: true } }
    );
    return res.json({ success: true });
  } catch (error) {
    console.error("markNotificationRead error:", error);
    return res.status(500).json({ error: "Failed to mark notification read" });
  }
};

export const markAllNotificationsRead = async (req, res) => {
  try {
    const userId = req.session?.userId;
    await Notification.updateMany(
      { userId, isRead: false },
      { $set: { isRead: true } }
    );
    return res.json({ success: true });
  } catch (error) {
    console.error("markAllNotificationsRead error:", error);
    return res.status(500).json({ error: "Failed to mark all notifications read" });
  }
};

export const deleteNotification = async (req, res) => {
  try {
    const userId = req.session?.userId;
    const { id } = req.params;
    await Notification.deleteOne({ _id: id, userId });
    return res.json({ success: true });
  } catch (error) {
    console.error("deleteNotification error:", error);
    return res.status(500).json({ error: "Failed to delete notification" });
  }
};

export const clearAllNotifications = async (req, res) => {
  try {
    const userId = req.session?.userId;
    await Notification.deleteMany({ userId });
    return res.json({ success: true });
  } catch (error) {
    console.error("clearAllNotifications error:", error);
    return res.status(500).json({ error: "Failed to clear notifications" });
  }
};
