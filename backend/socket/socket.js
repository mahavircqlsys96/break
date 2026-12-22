const { Op } = require('sequelize');
const {
  users,
  chatRoom,
  messages,
  bookings,
  properties,
  blockedUsers,
  clearedChats,
  contactUs,
  reportUser,
} = require('../models');
const helper = require('../helpers/helper');
const middleware = require('../middleware/authMiddleware');

const parseJsonSafe = (val, fallback = null) => {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
};

const normalizeMessageType = (val) => {
  if (!val) return 'text';
  if (Buffer.isBuffer(val)) return val.toString('utf8');
  return String(val);
};

const formatMessage = (m, currentUserId) => {
  const item = typeof m.toJSON === 'function' ? m.toJSON() : { ...m };
  const isRead = Boolean(item.isRead);
  const isDelivered = Boolean(item.isDelivered || isRead);
  return {
    id: item.id,
    messageId: item.id,
    roomId: item.roomId,
    bookingId: item.bookingId || null,
    senderId: item.senderId,
    receiverId: item.receiverId,
    message: item.message,
    messageType: normalizeMessageType(item.messageType),
    mediaUrl: item.mediaUrl || null,
    metadata: parseJsonSafe(item.metadata, null),
    isDelivered,
    deliveredAt: item.deliveredAt || item.readAt || null,
    isRead,
    readAt: item.readAt || null,
    createdAt: item.createdAt,
    isMine: Number(item.senderId) === Number(currentUserId),
  };
};

const extractTokenFromInput = (socket, data) => {
  let raw = null;
  if (data && typeof data === 'object') {
    for (const [k, v] of Object.entries(data)) {
      const cleanKey = k.trim().toLowerCase();
      if ((cleanKey === 'token' || cleanKey === 'authorization') && v) {
        raw = v;
        break;
      }
    }
  }
  if (!raw && socket?.handshake) {
    raw =
      socket.handshake.auth?.token ||
      socket.handshake.headers?.authorization ||
      socket.handshake.headers?.token ||
      socket.handshake.query?.token ||
      null;
  }
  if (!raw && socket?.authToken) {
    raw = socket.authToken;
  }
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.toLowerCase().startsWith('bearer ') ? trimmed.slice(7).trim() : trimmed;
};

async function authenticateSocket(socket, eventName, data) {
  const token = extractTokenFromInput(socket, data);
  if (!token) {
    socket.emit(eventName, { code: 400, message: 'Token is required', body: {} });
    return null;
  }
  const check = await middleware.authenticateToken(token);
  if (!check.success || !check.user) {
    socket.emit(eventName, { code: 401, message: 'Session Expired', body: {} });
    return null;
  }
  socket.authToken = token;
  socket.userId = check.user.id;
  if (typeof socket.join === 'function') {
    socket.join(`user_${check.user.id}`);
  }
  return check.user;
}

async function resolveBookingContext(bookingId) {
  if (!bookingId) return null;
  try {
    return await bookings.findByPk(Number(bookingId), {
      attributes: ['id', 'userId', 'propertyId', 'bookingNumber', 'status', 'checkInDate', 'checkOutDate'],
      include: [
        {
          model: properties,
          as: 'property',
          paranoid: false,
          attributes: ['id', 'hostId', 'basicInfo', 'location', 'checkInInstructions', 'houseRules'],
          required: false,
        },
      ],
    });
  } catch {
    return null;
  }
}

const inFlightDirectRoomOps = new Map();

function buildDirectRoomKey({ senderId, receiverId, propertyId = null, bookingId = null }) {
  if (bookingId) return `booking:${Number(bookingId)}`;
  const u1 = Math.min(Number(senderId), Number(receiverId));
  const u2 = Math.max(Number(senderId), Number(receiverId));
  if (propertyId) return `pre:${u1}:${u2}:prop:${Number(propertyId)}`;
  return `direct:${u1}:${u2}`;
}

async function findOrCreateDirectRoom({ senderId, receiverId, propertyId = null, bookingId = null, roomId = null }) {
  const reqBookingId = bookingId ? Number(bookingId) : null;
  let reqPropertyId = propertyId ? Number(propertyId) : null;

  if (reqBookingId && !reqPropertyId) {
    const linkedBooking = await resolveBookingContext(reqBookingId);
    if (linkedBooking?.propertyId) {
      reqPropertyId = Number(linkedBooking.propertyId);
    }
  }

  const participantWhere = {
    roomType: 'direct',
    [Op.or]: [
      { senderId, receiverId },
      { senderId: receiverId, receiverId: senderId },
    ],
  };

  if (roomId) {
    const candidate = await chatRoom.findOne({ where: { id: Number(roomId), ...participantWhere } });
    if (candidate) {
      const bookingConflict =
        reqBookingId && candidate.bookingId && Number(candidate.bookingId) !== reqBookingId;
      const preBookingConflict =
        !reqBookingId &&
        reqPropertyId &&
        (candidate.bookingId || (candidate.propertyId && Number(candidate.propertyId) !== reqPropertyId));
      if (!bookingConflict && !preBookingConflict) {
        return candidate;
      }
    }
  }

  const roomKey = buildDirectRoomKey({
    senderId,
    receiverId,
    propertyId: reqPropertyId,
    bookingId: reqBookingId,
  });

  if (inFlightDirectRoomOps.has(roomKey)) {
    return inFlightDirectRoomOps.get(roomKey);
  }

  const roomPromise = (async () => {
    let room = null;

    if (reqBookingId) {
      // Enforce strictly one canonical direct room per booking
      room = await chatRoom.findOne({
        where: { roomType: 'direct', bookingId: reqBookingId },
        order: [['id', 'ASC']],
      });
    } else if (reqPropertyId) {
      room = await chatRoom.findOne({
        where: { ...participantWhere, propertyId: reqPropertyId, bookingId: null },
        order: [['id', 'ASC']],
      });
    } else {
      room = await chatRoom.findOne({
        where: { ...participantWhere, propertyId: null, bookingId: null },
        order: [['id', 'ASC']],
      });
      if (!room) {
        room = await chatRoom.findOne({
          where: participantWhere,
          order: [['updatedAt', 'DESC'], ['id', 'ASC']],
        });
      }
    }

    if (!room) {
      try {
        room = await chatRoom.create({
          senderId,
          receiverId,
          propertyId: reqPropertyId || null,
          bookingId: reqBookingId || null,
          roomType: 'direct',
          roomKey,
        });
      } catch (err) {
        const isDup =
          err?.name === 'SequelizeUniqueConstraintError' ||
          err?.parent?.code === 'ER_DUP_ENTRY' ||
          err?.original?.code === 'ER_DUP_ENTRY';
        if (!isDup) throw err;

        room = await chatRoom.findOne({
          where: reqBookingId
            ? { roomType: 'direct', bookingId: reqBookingId }
            : { [Op.or]: [{ roomKey }, ...(reqPropertyId ? [{ ...participantWhere, propertyId: reqPropertyId, bookingId: null }] : [participantWhere])] },
          order: [['id', 'ASC']],
        });
      }
    } else if (typeof room.update === 'function') {
      const updates = {};
      if (reqBookingId && !room.bookingId) updates.bookingId = reqBookingId;
      if (reqPropertyId && !room.propertyId) updates.propertyId = reqPropertyId;
      if (!room.roomKey) updates.roomKey = roomKey;
      if (Object.keys(updates).length > 0) {
        try {
          await room.update(updates);
        } catch {
          // Ignore roomKey collision on legacy duplicate row; dedup handles cleanup
        }
      }
    }

    return room;
  })();

  inFlightDirectRoomOps.set(roomKey, roomPromise);
  try {
    return await roomPromise;
  } finally {
    if (inFlightDirectRoomOps.get(roomKey) === roomPromise) {
      inFlightDirectRoomOps.delete(roomKey);
    }
  }
}

module.exports = function (io) {
  io.on('connection', function (socket) {
    console.log(`[Socket] New connection: ${socket.id}`);

    // Normalize incoming payloads (supports JSON strings & trims accidental whitespace in keys)
    socket.use((packet, next) => {
      if (Array.isArray(packet) && packet.length > 1) {
        let arg = packet[1];
        if (typeof arg === 'string') {
          arg = parseJsonSafe(arg, arg);
        }
        if (arg && typeof arg === 'object' && !Array.isArray(arg)) {
          const normalized = {};
          for (const [k, v] of Object.entries(arg)) {
            normalized[k.trim()] = v;
          }
          packet[1] = normalized;
        }
      }
      next();
    });

    /**
     * 1. connectUser: Authenticate, store socketId, join personal room & notify presence.
     */
    socket.on('connectUser', async (data) => {
      try {
        const user = await authenticateSocket(socket, 'connectUser', data);
        if (!user) return;

        const userId = user.id;
        socket.userId = userId;

        await users.update({ socketId: socket.id }, { where: { id: userId } });
        socket.join(`user_${userId}`);

        // Rejoin all rooms the user belongs to for room broadcasts (typing, receipts, etc.)
        const userRooms = await chatRoom.findAll({
          where: { [Op.or]: [{ senderId: userId }, { receiverId: userId }] },
          attributes: ['id'],
          raw: true,
        });
        for (const r of userRooms) {
          socket.join(`room_${r.id}`);
        }

        const totalUnread = await messages.count({
          where: { receiverId: userId, isRead: false },
        });

        io.emit('userPresence', {
          userId,
          isOnline: true,
          lastSeenAt: new Date().toISOString(),
        });

        socket.emit('connectUser', {
          code: 200,
          message: 'User connected successfully',
          body: {
            userId,
            socketId: socket.id,
            totalUnread,
          },
        });

        // Replay undelivered messages upon recipient reconnect so client can render and emit deliveredMsg
        try {
          if (typeof messages.findAll === 'function') {
            const undelivered = await messages.findAll({
              where: { receiverId: userId, isDelivered: false },
              order: [['id', 'ASC']],
              limit: 100,
            });
            if (undelivered && undelivered.length > 0) {
              const senderIds = [...new Set(undelivered.map((m) => Number(m.senderId)).filter(Boolean))];
              const replayRoomIds = [...new Set(undelivered.map((m) => Number(m.roomId)).filter(Boolean))];
              const [senderRows, roomRows] = await Promise.all([
                senderIds.length && typeof users.findAll === 'function'
                  ? users.findAll({ where: { id: senderIds }, attributes: ['id', 'name', 'image', 'role'], raw: true })
                  : [],
                replayRoomIds.length && typeof chatRoom.findAll === 'function'
                  ? chatRoom.findAll({ where: { id: replayRoomIds }, attributes: ['id', 'propertyId'], raw: true })
                  : [],
              ]);
              const senderMap = new Map((senderRows || []).map((s) => [Number(s.id), s]));
              const propMap = new Map((roomRows || []).map((r) => [Number(r.id), r.propertyId || null]));
              for (const msg of undelivered) {
                const sInfo = senderMap.get(Number(msg.senderId));
                socket.emit('newMessage', {
                  code: 200,
                  message: 'New message received',
                  body: {
                    ...formatMessage(msg, userId),
                    propertyId: propMap.get(Number(msg.roomId)) || null,
                    isMine: false,
                    ...(sInfo
                      ? {
                          sender: {
                            id: sInfo.id,
                            name: sInfo.name || 'User',
                            image: sInfo.image || null,
                            role: sInfo.role || 'User',
                          },
                        }
                      : {}),
                  },
                });
              }
            }
          }
        } catch (replayErr) {
          console.error('[Socket] connectUser replay error:', replayErr.message);
        }
      } catch (error) {
        console.error('[Socket] connectUser error:', error);
        socket.emit('connectUser', { code: 500, message: 'Internal Server Error', body: {} });
      }
    });

    /**
     * 2. disconnect: Clear socketId & broadcast offline status.
     */
    socket.on('disconnect', async (reason) => {
      try {
        const socketId = socket.id;
        const user = await users.findOne({ where: { socketId }, attributes: ['id'], raw: true });
        await users.update({ socketId: null }, { where: { socketId } });

        if (user) {
          io.emit('userPresence', {
            userId: user.id,
            isOnline: false,
            lastSeenAt: new Date().toISOString(),
          });
        }
        console.log(`[Socket] Disconnected socketId: ${socketId}, reason: ${reason}`);
      } catch (error) {
        console.error('[Socket] disconnect error:', error);
      }
    });

    /**
     * 3. initChat / joinRoom: Start or open a conversation before a booking exists.
     * Payload: { token, receiverId, propertyId?, bookingId? }
     */
    const handleInitChat = async (eventName, data) => {
      try {
        const user = await authenticateSocket(socket, eventName, data);
        if (!user) return;

        const senderId = user.id;
        let receiverId = data.receiverId ? Number(data.receiverId) : null;
        let propertyId = data.propertyId ? Number(data.propertyId) : null;
        const bookingId = data.bookingId ? Number(data.bookingId) : null;

        if (bookingId && (!receiverId || !propertyId)) {
          const bookingCtx = await resolveBookingContext(bookingId);
          if (bookingCtx) {
            if (!propertyId && bookingCtx.propertyId) {
              propertyId = Number(bookingCtx.propertyId);
            }
            if (!receiverId) {
              receiverId =
                Number(bookingCtx.userId) === Number(senderId)
                  ? Number(bookingCtx.property?.hostId || 0) || null
                  : Number(bookingCtx.userId);
            }
          }
        }

        if (!receiverId) {
          return socket.emit(eventName, { code: 400, message: 'receiverId is required', body: {} });
        }

        const room = await findOrCreateDirectRoom({ senderId, receiverId, propertyId, bookingId });
        socket.join(`room_${room.id}`);

        const otherUser = await users.findByPk(receiverId, {
          attributes: ['id', 'name', 'image', 'role', 'socketId', 'updatedAt'],
          raw: true,
        });

        const [blockByMe, blockByOther] = await Promise.all([
          blockedUsers.findOne({ where: { blockerId: senderId, blockedUserId: receiverId } }),
          blockedUsers.findOne({ where: { blockerId: receiverId, blockedUserId: senderId } }),
        ]);

        const payload = {
          code: 200,
          message: 'Chat room ready',
          body: {
            roomId: room.id,
            propertyId: room.propertyId ?? propertyId ?? null,
            bookingId: bookingId ? (room.bookingId ?? bookingId) : null,
            roomType: room.roomType || 'direct',
            otherUser: otherUser
              ? {
                  id: otherUser.id,
                  name: otherUser.name,
                  image: otherUser.image,
                  role: otherUser.role,
                  isOnline: Boolean(otherUser.socketId),
                  lastSeenAt: otherUser.updatedAt,
                }
              : null,
            blockByMe: Boolean(blockByMe),
            blockByOther: Boolean(blockByOther),
          },
        };

        socket.emit(eventName, payload);
        if (eventName === 'joinRoom') {
          socket.emit('initChat', payload);
        }
      } catch (error) {
        console.error(`[Socket] ${eventName} error:`, error);
        socket.emit(eventName, { code: 500, message: 'Failed to initialize chat', body: {} });
      }
    };

    socket.on('initChat', (data) => handleInitChat('initChat', data));
    socket.on('joinRoom', (data) => handleInitChat('joinRoom', data));

    /**
     * 4. sendMessage: Supports text, photo ('image'), check-in guide ('checkin_guide'), pre-booking chats,
     * persistent blocking, unread count calculation, and real-time delivery + alerts.
     */
    socket.on('sendMessage', async (getData) => {
      try {
        const senderAuth = await authenticateSocket(socket, 'sendMessage', getData);
        if (!senderAuth) return;

        const senderId = senderAuth.id;
        const requestedRoomId = getData.roomId ? Number(getData.roomId) : null;
        const bookingId = getData.bookingId ? Number(getData.bookingId) : null;
        let receiverId = getData.receiverId ? Number(getData.receiverId) : null;
        let propertyId = getData.propertyId ? Number(getData.propertyId) : null;
        const messageType = String(getData.messageType || 'text').trim() || 'text';
        const mediaUrl = getData.mediaUrl || null;
        const textMessage = getData.message ? String(getData.message).trim() : '';

        let bookingCtx = null;
        if (bookingId) {
          bookingCtx = await resolveBookingContext(bookingId);
          if (bookingCtx) {
            if (!propertyId && bookingCtx.propertyId) {
              propertyId = Number(bookingCtx.propertyId);
            }
            if (!receiverId) {
              receiverId =
                Number(bookingCtx.userId) === Number(senderId)
                  ? Number(bookingCtx.property?.hostId || 0) || null
                  : Number(bookingCtx.userId);
            }
          }
        }

        if (!receiverId) {
          return socket.emit('sendMessage', { code: 400, message: 'receiverId is required', body: {} });
        }

        let rawMetadata = getData.metadata ?? getData.guide ?? getData.checkInGuide ?? getData.checkInDetails ?? null;
        let parsedMetadata = rawMetadata ? parseJsonSafe(rawMetadata, typeof rawMetadata === 'object' ? rawMetadata : null) : null;

        // Also accept flat guide attributes on payload when sending checkin_guide
        const flatGuideFields = {};
        for (const key of [
          'checkInTime',
          'checkOutTime',
          'doorCode',
          'wifiName',
          'wifiPassword',
          'parkingInfo',
          'arrivalInstructions',
          'houseManual',
        ]) {
          if (getData[key] !== undefined && getData[key] !== null) {
            flatGuideFields[key] = getData[key];
          }
        }

        if (messageType === 'checkin_guide') {
          const propInstructions = parseJsonSafe(bookingCtx?.property?.checkInInstructions, {});
          const propRules = parseJsonSafe(bookingCtx?.property?.houseRules, {});
          const hydratedGuide = {
            ...(bookingId ? { bookingId } : {}),
            ...(bookingCtx?.bookingNumber ? { bookingNumber: bookingCtx.bookingNumber } : {}),
            ...(propertyId ? { propertyId } : {}),
            ...(propInstructions && typeof propInstructions === 'object' ? propInstructions : {}),
            ...(propRules?.checkInTime ? { checkInTime: propRules.checkInTime } : {}),
            ...(propRules?.checkOutTime ? { checkOutTime: propRules.checkOutTime } : {}),
            ...flatGuideFields,
            ...(parsedMetadata && typeof parsedMetadata === 'object' ? parsedMetadata : {}),
          };
          if (Object.keys(hydratedGuide).length > 0) {
            parsedMetadata = hydratedGuide;
          }
        } else if (!parsedMetadata && Object.keys(flatGuideFields).length > 0) {
          parsedMetadata = flatGuideFields;
        }

        const metadata = parsedMetadata
          ? JSON.stringify(parsedMetadata)
          : typeof rawMetadata === 'string' && rawMetadata.trim()
          ? rawMetadata.trim()
          : null;

        if (!textMessage && !mediaUrl && !metadata) {
          return socket.emit('sendMessage', { code: 400, message: 'Message content cannot be empty', body: {} });
        }

        // Enforce persistent block check
        const [blockedByMe, blockedByOther] = await Promise.all([
          blockedUsers.findOne({ where: { blockerId: senderId, blockedUserId: receiverId } }),
          blockedUsers.findOne({ where: { blockerId: receiverId, blockedUserId: senderId } }),
        ]);
        if (blockedByMe || blockedByOther) {
          return socket.emit('sendMessage', {
            code: 403,
            message: blockedByMe ? 'Unblock user to send a message' : 'You cannot send messages to this user',
            body: {},
          });
        }

        const room = await findOrCreateDirectRoom({
          senderId,
          receiverId,
          propertyId,
          bookingId,
          roomId: requestedRoomId,
        });
        socket.join(`room_${room.id}`);

        const resolvedBookingId = bookingId || room.bookingId || null;
        const resolvedPropertyId = propertyId || room.propertyId || null;

        const createdMsg = await messages.create({
          senderId,
          receiverId,
          roomId: room.id,
          bookingId: resolvedBookingId,
          message:
            textMessage ||
            (messageType === 'image'
              ? 'Sent a photo'
              : messageType === 'checkin_guide'
              ? 'Shared check-in guide'
              : 'Sent a message'),
          messageType,
          mediaUrl,
          metadata,
          isDelivered: false,
          deliveredAt: null,
          isRead: false,
          readAt: null,
        });

        await chatRoom.update(
          { lastMsgId: createdMsg.id, updatedAt: new Date() },
          { where: { id: room.id } }
        );

        // Unhide room for both participants on new activity
        await clearedChats.update(
          { isHidden: false },
          { where: { roomId: room.id } }
        );

        const [sender, receiver, roomUnreadForReceiver, totalUnreadForReceiver] = await Promise.all([
          users.findByPk(senderId, { attributes: ['id', 'name', 'image', 'role'], raw: true }),
          users.findByPk(receiverId, {
            attributes: ['id', 'name', 'image', 'role', 'socketId', 'deviceToken', 'isNotification'],
            raw: true,
          }),
          messages.count({ where: { roomId: room.id, receiverId, isRead: false } }),
          messages.count({ where: { receiverId, isRead: false } }),
        ]);

        const payloadBody = {
          ...formatMessage(createdMsg, senderId),
          bookingId: resolvedBookingId,
          propertyId: resolvedPropertyId,
          unreadCount: roomUnreadForReceiver,
          totalUnreadCount: totalUnreadForReceiver,
          sender: {
            id: sender?.id || senderId,
            name: sender?.name || 'User',
            image: sender?.image || null,
            role: sender?.role || 'User',
          },
          receiver: {
            id: receiver?.id || receiverId,
            name: receiver?.name || 'User',
            image: receiver?.image || null,
            role: receiver?.role || 'User',
          },
        };

        // Sender acknowledgement
        socket.emit('sendMessage', {
          code: 200,
          message: 'Message sent successfully',
          body: payloadBody,
        });

        // Receiver incoming payload
        const receiverPayload = {
          code: 200,
          message: 'New message received',
          body: { ...payloadBody, isMine: false },
        };

        const userRoom = `user_${receiverId}`;
        const userRoomSockets = io.sockets?.adapter?.rooms?.get?.(userRoom);
        io.to(userRoom).emit('sendMessage', receiverPayload);
        io.to(userRoom).emit('newMessage', receiverPayload);
        io.to(userRoom).emit('message_alert', receiverPayload);

        // Also deliver to receiver.socketId if live and not in user_<id>, or if adapter room wasn't tracked
        if (receiver?.socketId && (!userRoomSockets || !userRoomSockets.has(receiver.socketId))) {
          io.to(receiver.socketId).emit('sendMessage', receiverPayload);
          io.to(receiver.socketId).emit('newMessage', receiverPayload);
          io.to(receiver.socketId).emit('message_alert', receiverPayload);
        }

        if (receiver && receiver.deviceToken && receiver.isNotification !== 'Off') {
          try {
            helper.sendPushNotification({
              token: receiver.deviceToken,
              title: `New message from ${sender?.name || 'Break User'}`,
              body: textMessage || (messageType === 'checkin_guide' ? 'Shared check-in guide' : 'Sent an attachment'),
              type: 'chat_message',
              sender_id: senderId,
              sender_name: sender?.name || '',
              sender_image: sender?.image || '',
              request_id: resolvedBookingId,
            });
          } catch (notifErr) {
            console.error('[Socket] Push error:', notifErr.message);
          }
        }
      } catch (error) {
        console.error('[Socket] sendMessage error:', error);
        socket.emit('sendMessage', { code: 500, message: 'Failed to send message', body: {} });
      }
    });

    /**
     * 5. inbox: Persistent conversations list with real unread counts & clear/hide support.
     */
    socket.on('inbox', async (getData) => {
      try {
        const user = await authenticateSocket(socket, 'inbox', getData);
        if (!user) return;

        const userId = user.id;
        const page = parseInt(getData.page) || 1;
        const limit = parseInt(getData.limit) || 20;
        const offset = (page - 1) * limit;

        const clearedList = await clearedChats.findAll({
          where: { userId },
          raw: true,
        });
        const clearedMap = new Map(clearedList.map((c) => [c.roomId, c]));
        const hiddenRoomIds = clearedList.filter((c) => c.isHidden).map((c) => c.roomId);

        const whereRoom = {
          [Op.or]: [{ senderId: userId }, { receiverId: userId }],
          ...(hiddenRoomIds.length > 0 ? { id: { [Op.notIn]: hiddenRoomIds } } : {}),
        };

        const { count, rows } = await chatRoom.findAndCountAll({
          where: whereRoom,
          include: [
            {
              model: messages,
              as: 'lastMsg',
              attributes: ['id', 'message', 'messageType', 'mediaUrl', 'createdAt', 'senderId', 'isRead'],
              required: false,
            },
            {
              model: bookings,
              as: 'booking',
              attributes: ['id', 'propertyId', 'status', 'amount', 'bookingNumber'],
              required: false,
            },
            {
              model: properties,
              as: 'property',
              paranoid: false,
              attributes: ['id', 'basicInfo', 'location'],
              required: false,
            },
          ],
          order: [['updatedAt', 'DESC']],
          limit,
          offset,
        });

        const otherUserIds = rows.map((r) => (r.senderId === userId ? r.receiverId : r.senderId));
        const otherUsers = otherUserIds.length
          ? await users.findAll({
              where: { id: otherUserIds },
              attributes: ['id', 'name', 'image', 'role', 'socketId', 'updatedAt'],
              raw: true,
            })
          : [];
        const userMap = new Map(otherUsers.map((u) => [u.id, u]));

        // Count real unread per room
        const roomIds = rows.map((r) => r.id);
        const unreadRows = roomIds.length
          ? await messages.findAll({
              where: { roomId: roomIds, receiverId: userId, isRead: false },
              attributes: ['roomId', [messages.sequelize.fn('COUNT', messages.sequelize.col('id')), 'cnt']],
              group: ['roomId'],
              raw: true,
            })
          : [];
        const unreadMap = new Map(unreadRows.map((u) => [Number(u.roomId), Number(u.cnt)]));

        const formatted = rows.map((r) => {
          const item = r.toJSON();
          const otherId = item.senderId === userId ? item.receiverId : item.senderId;
          const participant = userMap.get(otherId) || { id: otherId, name: 'User' };
          const clearInfo = clearedMap.get(item.id);
          const msgCleared =
            clearInfo && item.lastMsg && Number(item.lastMsg.id) <= Number(clearInfo.clearedBeforeMessageId);

          return {
            roomId: item.id,
            roomType: item.roomType || 'direct',
            bookingId: item.bookingId,
            propertyId: item.propertyId || item.booking?.propertyId || null,
            property: item.property || null,
            booking: item.booking || null,
            otherUser: {
              id: participant.id,
              name: participant.name,
              image: participant.image || null,
              role: participant.role || 'User',
              isOnline: Boolean(participant.socketId),
              lastSeenAt: participant.updatedAt || null,
            },
            lastMessage: msgCleared ? '' : item.lastMsg ? item.lastMsg.message : '',
            lastMessageId: msgCleared ? null : item.lastMsg ? item.lastMsg.id : null,
            lastMessageType: item.lastMsg ? normalizeMessageType(item.lastMsg.messageType) : 'text',
            lastMessageTime: item.lastMsg ? item.lastMsg.createdAt : item.updatedAt,
            unreadCount: unreadMap.get(Number(item.id)) || 0,
          };
        });

        // Defensive dedup per bookingId in case legacy duplicate rooms exist prior to migration
        const deduped = [];
        const seenBookingIds = new Map();
        for (const entry of formatted) {
          if (!entry.bookingId) {
            deduped.push(entry);
            continue;
          }
          const bKey = Number(entry.bookingId);
          if (!seenBookingIds.has(bKey)) {
            seenBookingIds.set(bKey, deduped.length);
            deduped.push(entry);
          } else {
            const existingIdx = seenBookingIds.get(bKey);
            const existing = deduped[existingIdx];
            if (!existing.lastMessageId && entry.lastMessageId) {
              deduped[existingIdx] = entry;
            }
          }
        }

        socket.emit('inbox', {
          code: 200,
          message: 'Inbox retrieved successfully',
          pagination: {
            total: Math.max(deduped.length, count - (formatted.length - deduped.length)),
            page,
            limit,
            totalPages: Math.ceil(Math.max(deduped.length, count - (formatted.length - deduped.length)) / limit),
          },
          body: deduped,
        });
      } catch (error) {
        console.error('[Socket] inbox error:', error);
        socket.emit('inbox', { code: 500, message: 'Failed to fetch inbox', body: [] });
      }
    });

    /**
     * 6. getMessages: Respects per-user clearedBeforeMessageId, includes read status & block flags.
     */
    socket.on('getMessages', async (getData) => {
      try {
        const user = await authenticateSocket(socket, 'getMessages', getData);
        if (!user) return;

        const senderId = user.id;
        const receiverId = getData.receiverId ? Number(getData.receiverId) : null;
        const filterPropertyId = getData.propertyId ? Number(getData.propertyId) : null;
        const filterBookingId = getData.bookingId ? Number(getData.bookingId) : null;
        let roomId = getData.roomId ? Number(getData.roomId) : null;
        const page = parseInt(getData.page) || 1;
        const limit = parseInt(getData.limit) || 30;
        const offset = (page - 1) * limit;

        if (!roomId && receiverId) {
          const roomWhere = {
            roomType: 'direct',
            [Op.or]: [
              { senderId, receiverId },
              { senderId: receiverId, receiverId: senderId },
            ],
            ...(filterBookingId
              ? { bookingId: filterBookingId }
              : filterPropertyId
              ? { propertyId: filterPropertyId, bookingId: null }
              : {}),
          };
          const room = await chatRoom.findOne({
            where: roomWhere,
            order: [['updatedAt', 'DESC'], ['id', 'DESC']],
          });
          if (room) roomId = room.id;
        }

        if (roomId) socket.join(`room_${roomId}`);

        let whereCondition;
        if (roomId) {
          whereCondition = { roomId };
        } else if (receiverId) {
          whereCondition = {
            [Op.or]: [
              { senderId, receiverId },
              { senderId: receiverId, receiverId: senderId },
            ],
          };
        } else {
          return socket.emit('getMessages', {
            code: 400,
            message: 'Either receiverId or roomId is required',
            body: [],
          });
        }

        if (roomId) {
          const cleared = await clearedChats.findOne({
            where: { roomId, userId: senderId },
            raw: true,
          });
          if (cleared && Number(cleared.clearedBeforeMessageId) > 0) {
            whereCondition.id = { [Op.gt]: Number(cleared.clearedBeforeMessageId) };
          }
        }

        const { count, rows } = await messages.findAndCountAll({
          where: whereCondition,
          order: [['id', 'DESC']],
          limit,
          offset,
        });

        let otherUser = null;
        let blockByMe = 0;
        let blockByOther = 0;

        if (receiverId) {
          otherUser = await users.findByPk(receiverId, {
            attributes: ['id', 'name', 'image', 'role', 'socketId', 'updatedAt'],
            raw: true,
          });
          const [bMe, bOther] = await Promise.all([
            blockedUsers.findOne({ where: { blockerId: senderId, blockedUserId: receiverId } }),
            blockedUsers.findOne({ where: { blockerId: receiverId, blockedUserId: senderId } }),
          ]);
          blockByMe = bMe ? 1 : 0;
          blockByOther = bOther ? 1 : 0;
        }

        socket.emit('getMessages', {
          code: 200,
          message: 'Messages retrieved successfully',
          roomId,
          pagination: {
            total: count,
            page,
            limit,
            totalPages: Math.ceil(count / limit),
            blockByMe,
            blockByOther,
          },
          otherUser: otherUser
            ? {
                id: otherUser.id,
                name: otherUser.name,
                image: otherUser.image,
                role: otherUser.role,
                isOnline: Boolean(otherUser.socketId),
                lastSeenAt: otherUser.updatedAt,
              }
            : null,
          body: rows.map((m) => formatMessage(m, senderId)),
        });
      } catch (error) {
        console.error('[Socket] getMessages error:', error);
        socket.emit('getMessages', { code: 500, message: 'Failed to fetch messages', body: [] });
      }
    });

    /**
     * 7. syncMessages: Catch-up after socket reconnect using afterMessageId or since timestamp,
     * plus undelivered replay & missed delivery/read receipts.
     */
    socket.on('syncMessages', async (getData) => {
      try {
        const user = await authenticateSocket(socket, 'syncMessages', getData);
        if (!user) return;

        const userId = user.id;
        const syncRoomId = getData.roomId ? Number(getData.roomId) : null;
        const syncLimit = parseInt(getData.limit) || 100;
        const receiptCutoffRaw = getData.receiptsSince || getData.since || null;
        const receiptCutoff = receiptCutoffRaw ? new Date(receiptCutoffRaw) : null;

        let whereClause;
        if (getData.afterMessageId || getData.since) {
          const baseCatchup = { [Op.or]: [{ senderId: userId }, { receiverId: userId }] };
          if (getData.afterMessageId) {
            baseCatchup.id = { [Op.gt]: Number(getData.afterMessageId) };
          } else if (getData.since) {
            baseCatchup.createdAt = { [Op.gt]: new Date(getData.since) };
          }
          whereClause = {
            ...(syncRoomId ? { roomId: syncRoomId } : {}),
            [Op.or]: [baseCatchup, { receiverId: userId, isDelivered: false }],
          };
        } else {
          whereClause = {
            [Op.or]: [{ senderId: userId }, { receiverId: userId }],
            ...(syncRoomId ? { roomId: syncRoomId } : {}),
          };
        }

        const missed = await messages.findAll({
          where: whereClause,
          order: [['id', 'ASC']],
          limit: syncLimit,
        });

        // Build missed delivery & read receipts for messages sent by this user
        const receiptWhere = {
          senderId: userId,
          ...(syncRoomId ? { roomId: syncRoomId } : {}),
          ...(receiptCutoff && !isNaN(receiptCutoff.getTime())
            ? {
                [Op.or]: [
                  { deliveredAt: { [Op.gt]: receiptCutoff } },
                  { readAt: { [Op.gt]: receiptCutoff } },
                ],
              }
            : {
                [Op.or]: [{ isDelivered: true }, { isRead: true }],
              }),
        };

        const sentWithStatus = await messages.findAll({
          where: receiptWhere,
          attributes: ['id', 'roomId', 'receiverId', 'isDelivered', 'deliveredAt', 'isRead', 'readAt'],
          order: [['id', 'ASC']],
          limit: syncLimit,
          raw: true,
        });

        const toIso = (dt) => (dt ? new Date(dt).toISOString() : null);
        const deliveredGroups = new Map();
        const readGroups = new Map();

        for (const m of sentWithStatus || []) {
          const effDeliveredAt = toIso(m.deliveredAt || (m.isRead ? m.readAt : null));
          if ((m.isDelivered || m.isRead) && effDeliveredAt) {
            const dKey = `${m.roomId}:${m.receiverId}:${effDeliveredAt}`;
            if (!deliveredGroups.has(dKey)) {
              deliveredGroups.set(dKey, {
                type: 'delivered',
                roomId: m.roomId,
                deliveredBy: m.receiverId,
                messageIds: [],
                deliveredAt: effDeliveredAt,
              });
            }
            deliveredGroups.get(dKey).messageIds.push(m.id);
          }
          const effReadAt = toIso(m.readAt);
          if (m.isRead && effReadAt) {
            const rKey = `${m.roomId}:${m.receiverId}:${effReadAt}`;
            if (!readGroups.has(rKey)) {
              readGroups.set(rKey, {
                type: 'read',
                roomId: m.roomId,
                readBy: m.receiverId,
                messageIds: [],
                lastReadMessageId: m.id,
                readAt: effReadAt,
              });
            }
            const rg = readGroups.get(rKey);
            rg.messageIds.push(m.id);
            rg.lastReadMessageId = Math.max(rg.lastReadMessageId, Number(m.id));
          }
        }

        const receipts = [...deliveredGroups.values(), ...readGroups.values()];

        const totalUnread = await messages.count({
          where: { receiverId: userId, isRead: false },
        });

        socket.emit('syncMessages', {
          code: 200,
          message: 'Messages synced',
          totalUnread,
          body: (missed || []).map((m) => formatMessage(m, userId)),
          receipts,
        });
      } catch (error) {
        console.error('[Socket] syncMessages error:', error);
        socket.emit('syncMessages', { code: 500, message: 'Failed to sync messages', body: [], receipts: [] });
      }
    });

    /**
     * 8a. deliveredMsg: Recipient confirms message delivery -> persists isDelivered & deliveredAt and emits 'messageDelivered' to sender.
     * Payload: { token, roomId?, messageIds?, messageId? }
     */
    socket.on('deliveredMsg', async (getData) => {
      try {
        const user = await authenticateSocket(socket, 'deliveredMsg', getData);
        if (!user) return;

        const recipientId = user.id;
        const roomId = getData.roomId ? Number(getData.roomId) : null;
        let requestedIds = [];
        if (Array.isArray(getData.messageIds)) {
          requestedIds = getData.messageIds.map(Number).filter((n) => Number.isInteger(n) && n > 0);
        } else if (getData.messageId) {
          const single = Number(getData.messageId);
          if (Number.isInteger(single) && single > 0) requestedIds = [single];
        }

        if (!roomId && requestedIds.length === 0) {
          return socket.emit('deliveredMsg', {
            code: 400,
            message: 'roomId or messageIds is required',
            body: {},
          });
        }

        const matched = await messages.findAll({
          where: {
            receiverId: recipientId,
            ...(roomId ? { roomId } : {}),
            ...(requestedIds.length > 0 ? { id: requestedIds } : { isDelivered: false }),
          },
          attributes: ['id', 'roomId', 'senderId', 'isDelivered', 'deliveredAt', 'isRead', 'readAt'],
          order: [['id', 'ASC']],
          raw: true,
        });

        const newlyDelivered = matched.filter((m) => !m.isDelivered && !m.isRead);
        const now = new Date();
        const nowIso = now.toISOString();

        if (newlyDelivered.length > 0) {
          await messages.update(
            { isDelivered: true, deliveredAt: now },
            {
              where: {
                id: newlyDelivered.map((m) => m.id),
                receiverId: recipientId,
                isDelivered: false,
              },
            }
          );

          // Group by roomId + senderId to emit clean messageDelivered receipt per sender
          const notifyGroups = new Map();
          for (const m of newlyDelivered) {
            const gKey = `${m.roomId}:${m.senderId}`;
            if (!notifyGroups.has(gKey)) {
              notifyGroups.set(gKey, { roomId: m.roomId, senderId: m.senderId, messageIds: [] });
            }
            notifyGroups.get(gKey).messageIds.push(m.id);
          }

          for (const grp of notifyGroups.values()) {
            const deliveredPayload = {
              code: 200,
              body: {
                roomId: grp.roomId,
                deliveredBy: recipientId,
                messageIds: grp.messageIds,
                deliveredAt: nowIso,
              },
            };
            const senderRoom = `user_${grp.senderId}`;
            const senderRoomSockets = io.sockets?.adapter?.rooms?.get?.(senderRoom);
            io.to(senderRoom).emit('messageDelivered', deliveredPayload);

            const senderUser = await users.findByPk(grp.senderId, { attributes: ['socketId'], raw: true });
            if (senderUser?.socketId && (!senderRoomSockets || !senderRoomSockets.has(senderUser.socketId))) {
              io.to(senderUser.socketId).emit('messageDelivered', deliveredPayload);
            }
          }
        }

        const firstExisting = matched.find((m) => m.deliveredAt || m.readAt);
        const ackTimestamp =
          newlyDelivered.length > 0
            ? nowIso
            : firstExisting
            ? new Date(firstExisting.deliveredAt || firstExisting.readAt).toISOString()
            : nowIso;

        socket.emit('deliveredMsg', {
          code: 200,
          message: newlyDelivered.length > 0 ? 'Messages marked as delivered' : 'Delivery status already recorded',
          body: {
            roomId: roomId || matched[0]?.roomId || null,
            deliveredBy: recipientId,
            messageIds: matched.map((m) => m.id),
            deliveredAt: ackTimestamp,
          },
        });
      } catch (error) {
        console.error('[Socket] deliveredMsg error:', error);
        socket.emit('deliveredMsg', { code: 500, message: 'Failed to mark messages as delivered', body: {} });
      }
    });

    /**
     * 8b. readMsg: Persists isRead & readAt (and backfills isDelivered) in DB and broadcasts 'messageRead' receipt to sender.
     */
    socket.on('readMsg', async (getData) => {
      try {
        const user = await authenticateSocket(socket, 'readMsg', getData);
        if (!user) return;

        const readerId = user.id;
        let roomId = getData.roomId ? Number(getData.roomId) : null;
        let otherUserId = getData.receiverId ? Number(getData.receiverId) : null;

        if (!roomId && otherUserId) {
          const room = await chatRoom.findOne({
            where: {
              [Op.or]: [
                { senderId: readerId, receiverId: otherUserId },
                { senderId: otherUserId, receiverId: readerId },
              ],
            },
          });
          if (room) roomId = room.id;
        }

        if (roomId && !otherUserId) {
          const room = await chatRoom.findByPk(roomId, { raw: true });
          if (room) {
            otherUserId = Number(room.senderId) === Number(readerId) ? room.receiverId : room.senderId;
          }
        }

        const unreadWhere = {
          receiverId: readerId,
          isRead: false,
          ...(roomId ? { roomId } : {}),
          ...(otherUserId ? { senderId: otherUserId } : {}),
        };

        const unreadMsgs = await messages.findAll({
          where: unreadWhere,
          attributes: ['id'],
          order: [['id', 'ASC']],
          raw: true,
        });
        const messageIds = unreadMsgs.map((m) => m.id);
        const lastReadMessageId = messageIds.length > 0 ? messageIds[messageIds.length - 1] : null;
        const readAt = new Date();

        if (messageIds.length > 0) {
          await messages.update(
            { isDelivered: true, deliveredAt: readAt },
            { where: { id: messageIds, isDelivered: false } }
          );
          await messages.update(
            { isRead: true, readAt },
            { where: { id: messageIds } }
          );
        }

        const receiptPayload = {
          code: 200,
          message: 'Messages marked as read',
          body: {
            roomId,
            readBy: readerId,
            messageIds,
            lastReadMessageId,
            readAt: readAt.toISOString(),
            unreadCount: 0,
          },
        };

        socket.emit('readMsg', receiptPayload);

        if (otherUserId) {
          io.to(`user_${otherUserId}`).emit('messageRead', receiptPayload.body);
          io.to(`user_${otherUserId}`).emit('readMsg', receiptPayload);
        }
        if (roomId) {
          socket.to(`room_${roomId}`).emit('messageRead', receiptPayload.body);
        }
      } catch (error) {
        console.error('[Socket] readMsg error:', error);
      }
    });

    /**
     * 9. clearChat / undoClearChat / hideRoom:
     * clearChat stores per-user watermark in clearedChats (does NOT erase other party's messages, supports undo).
     */
    socket.on('clearChat', async (getData) => {
      try {
        const user = await authenticateSocket(socket, 'clearChat', getData);
        if (!user) return;

        const roomId = Number(getData.roomId);
        if (!roomId) return socket.emit('clearChat', { code: 400, message: 'roomId is required' });

        const latest = await messages.findOne({
          where: { roomId },
          order: [['id', 'DESC']],
          attributes: ['id'],
          raw: true,
        });
        const watermark = latest ? Number(latest.id) : 0;

        const [row, created] = await clearedChats.findOrCreate({
          where: { roomId, userId: user.id },
          defaults: {
            clearedBeforeMessageId: watermark,
            clearedAt: new Date(),
            isHidden: Boolean(getData.hideRoom),
          },
        });
        if (!created) {
          await row.update({
            clearedBeforeMessageId: watermark,
            clearedAt: new Date(),
            isHidden: Boolean(getData.hideRoom),
          });
        }

        socket.emit('clearChat', {
          code: 200,
          message: 'Chat cleared successfully',
          body: { roomId, clearedBeforeMessageId: watermark, canUndo: true },
        });
      } catch (error) {
        console.error('[Socket] clearChat error:', error);
        socket.emit('clearChat', { code: 500, message: 'Something went wrong' });
      }
    });

    socket.on('undoClearChat', async (getData) => {
      try {
        const user = await authenticateSocket(socket, 'undoClearChat', getData);
        if (!user) return;

        const roomId = Number(getData.roomId);
        if (!roomId) return socket.emit('undoClearChat', { code: 400, message: 'roomId is required' });

        await clearedChats.update(
          { clearedBeforeMessageId: 0, clearedAt: null, isHidden: false },
          { where: { roomId, userId: user.id } }
        );

        socket.emit('undoClearChat', {
          code: 200,
          message: 'Chat history restored',
          body: { roomId },
        });
      } catch (error) {
        console.error('[Socket] undoClearChat error:', error);
      }
    });

    socket.on('hideRoom', async (getData) => {
      try {
        const user = await authenticateSocket(socket, 'hideRoom', getData);
        if (!user) return;

        const roomId = Number(getData.roomId);
        if (!roomId) return socket.emit('hideRoom', { code: 400, message: 'roomId is required' });

        const [row, created] = await clearedChats.findOrCreate({
          where: { roomId, userId: user.id },
          defaults: { isHidden: true },
        });
        if (!created) await row.update({ isHidden: true });

        socket.emit('hideRoom', { code: 200, message: 'Conversation hidden', body: { roomId } });
      } catch (error) {
        console.error('[Socket] hideRoom error:', error);
      }
    });

    /**
     * 10. Typing Indicators & Presence Lookup
     */
    socket.on('typing', async (data) => {
      try {
        const user = await authenticateSocket(socket, 'typing', data);
        if (!user) return;
        const payload = {
          roomId: data.roomId ? Number(data.roomId) : null,
          userId: user.id,
          isTyping: data.isTyping !== undefined ? Boolean(data.isTyping) : true,
        };
        if (data.receiverId) io.to(`user_${Number(data.receiverId)}`).emit('typingIndicator', payload);
        if (data.roomId) socket.to(`room_${Number(data.roomId)}`).emit('typingIndicator', payload);
      } catch (err) {
        console.error('[Socket] typing error:', err.message);
      }
    });

    socket.on('stopTyping', async (data) => {
      try {
        const user = await authenticateSocket(socket, 'stopTyping', data);
        if (!user) return;
        const payload = {
          roomId: data.roomId ? Number(data.roomId) : null,
          userId: user.id,
          isTyping: false,
        };
        if (data.receiverId) io.to(`user_${Number(data.receiverId)}`).emit('typingIndicator', payload);
        if (data.roomId) socket.to(`room_${Number(data.roomId)}`).emit('typingIndicator', payload);
      } catch (err) {
        console.error('[Socket] stopTyping error:', err.message);
      }
    });

    socket.on('getUserPresence', async (data) => {
      try {
        const user = await authenticateSocket(socket, 'getUserPresence', data);
        if (!user) return;
        const ids = Array.isArray(data.userIds)
          ? data.userIds.map(Number)
          : data.userId
          ? [Number(data.userId)]
          : [];
        if (ids.length === 0) {
          return socket.emit('getUserPresence', { code: 400, message: 'userId or userIds required', body: [] });
        }
        const rows = await users.findAll({
          where: { id: ids },
          attributes: ['id', 'socketId', 'updatedAt'],
          raw: true,
        });
        socket.emit('getUserPresence', {
          code: 200,
          message: 'Presence fetched',
          body: rows.map((u) => ({
            userId: u.id,
            isOnline: Boolean(u.socketId),
            lastSeenAt: u.updatedAt,
          })),
        });
      } catch (err) {
        console.error('[Socket] getUserPresence error:', err.message);
      }
    });

    /**
     * 11. Persistent Block / Unblock & Report Chat over Socket (synced with REST tables)
     */
    const handleBlockUnblock = async (eventName, data, forcedAction = null) => {
      try {
        const user = await authenticateSocket(socket, eventName, data);
        if (!user) return;

        const blockerId = user.id;
        const blockedUserId = Number(data.blockTo || data.blockedUserId || data.userId);
        if (!blockedUserId || blockedUserId === blockerId) {
          return socket.emit(eventName, { code: 400, message: 'Invalid user to block/unblock', body: {} });
        }

        const action = String(forcedAction || data.action || 'toggle').toLowerCase();
        const existing = await blockedUsers.findOne({ where: { blockerId, blockedUserId } });
        let isBlocked = false;

        if (action === 'unblock' || (action === 'toggle' && existing)) {
          if (existing) await existing.destroy();
          isBlocked = false;
        } else {
          if (!existing) {
            await blockedUsers.create({ blockerId, blockedUserId, reason: data.reason || null });
          }
          isBlocked = true;
        }

        const callerPayload = {
          code: 200,
          message: isBlocked ? 'User blocked successfully' : 'User unblocked successfully',
          body: { blockByMe: isBlocked ? 1 : 0, blockByOther: 0, blockedUserId, isBlocked },
        };
        socket.emit(eventName, callerPayload);
        if (eventName === 'unblockUser') {
          socket.emit('blockUser', callerPayload);
        }

        io.to(`user_${blockedUserId}`).emit('blockUser', {
          code: 200,
          message: isBlocked ? 'You were blocked by user' : 'You were unblocked by user',
          body: { blockByMe: 0, blockByOther: isBlocked ? 1 : 0, blockedBy: blockerId, isBlocked },
        });
      } catch (error) {
        console.error(`[Socket] ${eventName} error:`, error);
        socket.emit(eventName, { code: 500, message: 'Failed to update block status' });
      }
    };

    socket.on('blockUser', (data) => handleBlockUnblock('blockUser', data));
    socket.on('unblockUser', (data) => handleBlockUnblock('unblockUser', data, 'unblock'));

    const handleReportChat = async (eventName, data) => {
      try {
        const user = await authenticateSocket(socket, eventName, data);
        if (!user) return;

        const reporterId = user.id;
        const roomId = data.roomId ? Number(data.roomId) : null;
        const messageId = data.messageId ? Number(data.messageId) : null;
        const propertyId = data.propertyId ? Number(data.propertyId) : null;
        const reason = data.reason ? String(data.reason).trim() : '';
        const description = data.description || '';
        let reportedUserId = data.reportedUserId || data.userId ? Number(data.reportedUserId || data.userId) : null;

        if (!reason) {
          return socket.emit(eventName, { code: 400, message: 'reason is required', body: {} });
        }

        if (!reportedUserId && messageId) {
          const msg = await messages.findByPk(messageId, { raw: true });
          if (msg) {
            reportedUserId = Number(msg.senderId) === Number(reporterId) ? msg.receiverId : msg.senderId;
          }
        }
        if (!reportedUserId && roomId) {
          const room = await chatRoom.findByPk(roomId, { raw: true });
          if (room) {
            reportedUserId = Number(room.senderId) === Number(reporterId) ? room.receiverId : room.senderId;
          }
        }

        if (!reportedUserId && !propertyId && !roomId && !messageId) {
          return socket.emit(eventName, {
            code: 400,
            message: 'At least one target (roomId, messageId, reportedUserId, or propertyId) is required',
            body: {},
          });
        }

        const report = await reportUser.create({
          reporterId,
          reportedUserId,
          propertyId,
          roomId,
          messageId,
          reason,
          description,
        });

        socket.emit(eventName, {
          code: 200,
          message: 'Report submitted successfully',
          body: report,
        });
      } catch (error) {
        console.error(`[Socket] ${eventName} error:`, error);
        socket.emit(eventName, { code: 500, message: 'Failed to submit report', body: {} });
      }
    };

    socket.on('reportChat', (data) => handleReportChat('reportChat', data));
    socket.on('reportUser', (data) => handleReportChat('reportUser', data));

    /**
     * 12. Support Chat (Guest/Host <-> Break Support Agent)
     */
    const findOrCreateSupportRoom = async (userId) => {
      const adminUser = await users.findOne({ where: { role: 'Admin' }, attributes: ['id'], raw: true });
      const supportAgentId = adminUser ? adminUser.id : 1;
      let room = await chatRoom.findOne({
        where: {
          roomType: 'support',
          [Op.or]: [{ senderId: userId }, { receiverId: userId }],
        },
      });
      if (!room) {
        room = await chatRoom.create({
          senderId: userId,
          receiverId: supportAgentId,
          roomType: 'support',
        });
      }
      return { room, supportAgentId };
    };

    socket.on('support:join', async (data) => {
      try {
        const user = await authenticateSocket(socket, 'support:join', data);
        if (!user) return;
        const { room } = await findOrCreateSupportRoom(user.id);
        socket.join(`room_${room.id}`);
        socket.join(`support_${room.id}`);
        socket.emit('support:join', {
          code: 200,
          message: 'Connected to Break Support',
          body: { roomId: room.id, roomType: 'support' },
        });
      } catch (err) {
        console.error('[Socket] support:join error:', err.message);
      }
    });

    socket.on('support:sendMessage', async (data) => {
      try {
        const user = await authenticateSocket(socket, 'support:sendMessage', data);
        if (!user) return;

        const textMessage = data.message ? String(data.message).trim() : '';
        if (!textMessage) {
          return socket.emit('support:sendMessage', { code: 400, message: 'Message cannot be empty' });
        }

        let room;
        let receiverId;
        if (user.role === 'Admin' && data.roomId) {
          room = await chatRoom.findByPk(Number(data.roomId));
          if (!room) return socket.emit('support:sendMessage', { code: 404, message: 'Support room not found' });
          receiverId = Number(room.senderId) === Number(user.id) ? room.receiverId : room.senderId;
        } else {
          const res = await findOrCreateSupportRoom(user.id);
          room = res.room;
          receiverId = res.supportAgentId;
        }

        socket.join(`room_${room.id}`);
        const created = await messages.create({
          roomId: room.id,
          senderId: user.id,
          receiverId,
          message: textMessage,
          messageType: data.messageType || 'text',
          mediaUrl: data.mediaUrl || null,
          isRead: false,
        });
        await chatRoom.update({ lastMsgId: created.id, updatedAt: new Date() }, { where: { id: room.id } });

        // Mirror initial support tickets into contactUs if from guest/host
        if (user.role !== 'Admin') {
          try {
            await contactUs.create({
              userId: user.id,
              name: user.name || 'Break User',
              email: user.email || '',
              message: textMessage,
            });
          } catch {}
        }

        const payload = {
          code: 200,
          message: 'Support message sent',
          body: { ...formatMessage(created, user.id), roomType: 'support' },
        };

        socket.emit('support:sendMessage', payload);
        io.to(`user_${receiverId}`).emit('support:newMessage', payload);
        io.to('admin_panel').emit('support:newMessage', payload);
      } catch (err) {
        console.error('[Socket] support:sendMessage error:', err.message);
      }
    });

    socket.on('support:getMessages', async (data) => {
      try {
        const user = await authenticateSocket(socket, 'support:getMessages', data);
        if (!user) return;
        const { room } = await findOrCreateSupportRoom(user.id);
        const roomId = data.roomId ? Number(data.roomId) : room.id;
        const rows = await messages.findAll({
          where: { roomId },
          order: [['id', 'DESC']],
          limit: parseInt(data.limit) || 30,
        });
        socket.emit('support:getMessages', {
          code: 200,
          message: 'Support messages fetched',
          roomId,
          body: rows.map((m) => formatMessage(m, user.id)),
        });
      } catch (err) {
        console.error('[Socket] support:getMessages error:', err.message);
      }
    });
  });
};
