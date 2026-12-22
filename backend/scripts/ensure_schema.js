/**
 * Idempotent startup schema sync for columns and tables added after initial deployment.
 * Ensures live databases have all required tables/columns before handling API requests.
 */
async function ensureColumns(qi, tableName, columnSpecs) {
  const existing = await qi.describeTable(tableName);
  for (const [colName, colDef] of columnSpecs) {
    if (!existing[colName]) {
      await qi.addColumn(tableName, colName, colDef);
      console.log(`[ensureSchema] Added column ${tableName}.${colName}`);
    }
  }
}

async function ensureSchema(db) {
  try {
    const qi = db.sequelize.getQueryInterface();
    const { DataTypes } = db.Sequelize;

    // 1. Create any new tables if missing
    const newModels = [
      db.propertyCalendar,
      db.bookingChangeRequests,
      db.wishlistFolders,
      db.blockedUsers,
      db.clearedChats,
    ].filter(Boolean);

    for (const model of newModels) {
      await model.sync();
    }

    // 2. Ensure columns on existing tables
    await ensureColumns(qi, db.users.getTableName(), [
      ['idDocumentType', { type: DataTypes.ENUM('Emirates ID', 'Passport', 'UAE Pass'), allowNull: true }],
      ['idDocumentNumber', { type: DataTypes.STRING(100), allowNull: true }],
      ['idDocumentExpiry', { type: DataTypes.DATEONLY, allowNull: true }],
      ['idDocumentFront', { type: DataTypes.STRING(500), allowNull: true }],
      ['idDocumentBack', { type: DataTypes.STRING(500), allowNull: true }],
      ['selfieImage', { type: DataTypes.STRING(500), allowNull: true }],
      ['verificationStatus', { type: DataTypes.ENUM('Unverified', 'Pending', 'Verified', 'Rejected'), allowNull: false, defaultValue: 'Unverified' }],
      ['verificationNotes', { type: DataTypes.TEXT, allowNull: true }],
      ['verifiedAt', { type: DataTypes.DATE, allowNull: true }],
      ['holidayHomePermitDoc', { type: DataTypes.STRING(500), allowNull: true }],
      ['holidayHomePermitNumber', { type: DataTypes.STRING(100), allowNull: true }],
      ['holidayHomePermitStatus', { type: DataTypes.ENUM('Not_Uploaded', 'Pending', 'Approved', 'Rejected'), allowNull: false, defaultValue: 'Not_Uploaded' }],
      ['holidayHomePermitExpiry', { type: DataTypes.DATEONLY, allowNull: true }],
      ['accountHolderName', { type: DataTypes.STRING(255), allowNull: true }],
      ['bankName', { type: DataTypes.STRING(255), allowNull: true }],
      ['iban', { type: DataTypes.STRING(50), allowNull: true }],
      ['trn', { type: DataTypes.STRING(50), allowNull: true }],
      ['payoutStatus', { type: DataTypes.ENUM('Not_Added', 'Pending', 'Verified', 'Rejected'), allowNull: false, defaultValue: 'Not_Added' }],
      ['admin_commission', { type: DataTypes.DECIMAL(5, 2), allowNull: true, defaultValue: 15.0 }],
    ]);

    await ensureColumns(qi, db.properties.getTableName(), [
      ['reviewStatus', { type: DataTypes.ENUM('Draft', 'In_Review', 'Approved', 'Rejected'), allowNull: false, defaultValue: 'In_Review' }],
      ['rejectionReason', { type: DataTypes.TEXT, allowNull: true }],
      ['houseRules', { type: DataTypes.TEXT, allowNull: true }],
      ['bookingSettings', { type: DataTypes.TEXT, allowNull: true }],
      ['checkInInstructions', { type: DataTypes.TEXT, allowNull: true }],
    ]);

    await ensureColumns(qi, db.bookings.getTableName(), [
      ['bookingNumber', { type: DataTypes.STRING(40), allowNull: true }],
      ['checkInDate', { type: DataTypes.DATEONLY, allowNull: true }],
      ['checkOutDate', { type: DataTypes.DATEONLY, allowNull: true }],
      ['paymentMethod', { type: DataTypes.STRING(30), allowNull: false, defaultValue: 'card' }],
      ['payoutStatus', { type: DataTypes.ENUM('scheduled', 'processing', 'paid', 'on_hold'), allowNull: false, defaultValue: 'scheduled' }],
      ['payoutPaidAt', { type: DataTypes.DATE, allowNull: true }],
      ['cancellationReason', { type: DataTypes.TEXT, allowNull: true }],
      ['cancelledAt', { type: DataTypes.DATE, allowNull: true }],
    ]);

    await ensureColumns(qi, db.reviews.getTableName(), [
      ['bookingId', { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }],
      ['reviewType', { type: DataTypes.ENUM('guest_to_property', 'host_to_guest'), allowNull: false, defaultValue: 'guest_to_property' }],
      ['photos', { type: DataTypes.TEXT, allowNull: true }],
      ['hostReply', { type: DataTypes.TEXT, allowNull: true }],
      ['hostRepliedAt', { type: DataTypes.DATE, allowNull: true }],
    ]);

    await ensureColumns(qi, db.wishlists.getTableName(), [
      ['folderId', { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }],
    ]);

    await ensureColumns(qi, db.reportUser.getTableName(), [
      ['propertyId', { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }],
      ['roomId', { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }],
      ['messageId', { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }],
    ]);

    const chatRoomTable = db.chatRoom.getTableName();
    await ensureColumns(qi, chatRoomTable, [
      ['propertyId', { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }],
      ['roomType', { type: DataTypes.ENUM('direct', 'support'), allowNull: false, defaultValue: 'direct' }],
      ['roomKey', { type: DataTypes.STRING(120), allowNull: true }],
    ]);

    // Deduplicate any concurrent duplicate chatRoom rows (e.g. duplicate booking rooms) & enforce unique roomKey
    if (typeof db.sequelize?.query === 'function') {
      try {
        const [rooms] = await db.sequelize.query(
          `SELECT id, senderId, receiverId, propertyId, bookingId, roomType, lastMsgId, roomKey FROM \`${chatRoomTable}\` ORDER BY id ASC`
        );
        const groups = new Map();
        for (const r of rooms) {
          const u1 = Math.min(Number(r.senderId), Number(r.receiverId));
          const u2 = Math.max(Number(r.senderId), Number(r.receiverId));
          let key;
          if (r.roomType === 'support') {
            key = `support:${u1}:${u2}`;
          } else if (r.bookingId) {
            key = `booking:${Number(r.bookingId)}`;
          } else if (r.propertyId) {
            key = `pre:${u1}:${u2}:prop:${Number(r.propertyId)}`;
          } else {
            key = `direct:${u1}:${u2}`;
          }
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(r);
        }

        const msgTable = db.messages.getTableName();
        const clearedTable = db.clearedChats ? db.clearedChats.getTableName() : 'clearedChats';

        for (const [key, list] of groups.entries()) {
          // Prefer earliest room with activity, fallback to lowest id
          list.sort((a, b) => {
            const aHas = a.lastMsgId ? 1 : 0;
            const bHas = b.lastMsgId ? 1 : 0;
            if (aHas !== bHas) return bHas - aHas;
            return Number(a.id) - Number(b.id);
          });
          const keep = list[0];
          const dups = list.slice(1);

          for (const dup of dups) {
            await db.sequelize.query(
              `UPDATE \`${msgTable}\` SET roomId = ? WHERE roomId = ?`,
              { replacements: [keep.id, dup.id] }
            );
            try {
              await db.sequelize.query(
                `UPDATE IGNORE \`${clearedTable}\` SET roomId = ? WHERE roomId = ?`,
                { replacements: [keep.id, dup.id] }
              );
              await db.sequelize.query(
                `DELETE FROM \`${clearedTable}\` WHERE roomId = ?`,
                { replacements: [dup.id] }
              );
            } catch {}
            await db.sequelize.query(
              `DELETE FROM \`${chatRoomTable}\` WHERE id = ?`,
              { replacements: [dup.id] }
            );
            console.log(`[ensureSchema] Merged duplicate chatRoom #${dup.id} -> #${keep.id} (${key})`);
          }

          if (dups.length > 0) {
            const [maxRows] = await db.sequelize.query(
              `SELECT MAX(id) AS maxId FROM \`${msgTable}\` WHERE roomId = ?`,
              { replacements: [keep.id] }
            );
            const maxMsgId = maxRows?.[0]?.maxId || keep.lastMsgId || null;
            if (maxMsgId) {
              await db.sequelize.query(
                `UPDATE \`${chatRoomTable}\` SET lastMsgId = ? WHERE id = ?`,
                { replacements: [maxMsgId, keep.id] }
              );
            }
          }

          if (keep.roomKey !== key) {
            await db.sequelize.query(
              `UPDATE \`${chatRoomTable}\` SET roomKey = ? WHERE id = ?`,
              { replacements: [key, keep.id] }
            );
          }
        }

        const [idxRows] = await db.sequelize.query(
          `SHOW INDEX FROM \`${chatRoomTable}\` WHERE Key_name = 'uniq_chatroom_roomKey'`
        );
        if (!idxRows || idxRows.length === 0) {
          await db.sequelize.query(
            `ALTER TABLE \`${chatRoomTable}\` ADD UNIQUE INDEX \`uniq_chatroom_roomKey\` (\`roomKey\`)`
          );
          console.log(`[ensureSchema] Added unique index uniq_chatroom_roomKey on ${chatRoomTable}`);
        }
      } catch (dedupErr) {
        console.error('[ensureSchema] chatRoom dedup/index error:', dedupErr.message);
      }
    }

    const messagesTable = db.messages.getTableName();
    await ensureColumns(qi, messagesTable, [
      ['mediaUrl', { type: DataTypes.STRING(500), allowNull: true }],
      ['metadata', { type: DataTypes.TEXT, allowNull: true }],
      ['isDelivered', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }],
      ['deliveredAt', { type: DataTypes.DATE, allowNull: true }],
      ['isRead', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }],
      ['readAt', { type: DataTypes.DATE, allowNull: true }],
    ]);

    // Ensure messages.messageType accepts strings like 'checkin_guide' (upgrade legacy ENUM/BLOB/short VARCHAR)
    try {
      const msgCols = await qi.describeTable(messagesTable);
      const msgTypeCol = String(msgCols.messageType?.type || '').toUpperCase();
      const varcharMatch = msgTypeCol.match(/^VARCHAR\((\d+)\)$/);
      if (!varcharMatch || Number(varcharMatch[1]) < 30) {
        await qi.changeColumn(messagesTable, 'messageType', {
          type: DataTypes.STRING(50),
          allowNull: false,
          defaultValue: 'text',
        });
        console.log(`[ensureSchema] Migrated ${messagesTable}.messageType from ${msgTypeCol} to VARCHAR(50)`);
      }
    } catch (msgColErr) {
      console.error('[ensureSchema] messageType column check error:', msgColErr.message);
    }

    // 3. Ensure default promo BREAK2026 & backfill missing booking dates/references
    if (db.bookings && db.bookingDates) {
      // Targeted backfill for legacy cancelled booking BRK-000039 (Feb 20-22, 2027)
      const b39 = await db.bookings.findOne({ where: { id: 39 } });
      if (b39) {
        const b39DatesCount = await db.bookingDates.count({ where: { bookingId: 39 } });
        if (b39DatesCount === 0) {
          await db.bookingDates.bulkCreate([
            { bookingId: 39, date: '2027-02-20', checkIn: '2027-02-20 15:00:00', checkOut: null },
            { bookingId: 39, date: '2027-02-21', checkIn: null, checkOut: '2027-02-22 11:00:00' },
          ]);
        }
        if (!b39.checkInDate || !b39.checkOutDate || !b39.bookingNumber) {
          await b39.update({
            bookingNumber: b39.bookingNumber || 'BRK-000039',
            checkInDate: b39.checkInDate || '2027-02-20',
            checkOutDate: b39.checkOutDate || '2027-02-22',
            noOfDays: b39.noOfDays || 2,
          });
        }
      }

      // Backfill checkInDate / checkOutDate / bookingNumber from bookingDates for older rows
      const missingMeta = await db.bookings.findAll({
        where: {
          [db.Sequelize.Op.or]: [
            { bookingNumber: null },
            { checkInDate: null },
            { checkOutDate: null },
          ],
        },
        include: [{ model: db.bookingDates, as: 'bookingDates', required: false }],
      });
      for (const b of missingMeta) {
        const dates = (b.bookingDates || []).map((d) => d).sort((a, c) => String(a.date).localeCompare(String(c.date)));
        const first = dates[0];
        const last = dates[dates.length - 1];
        let inStr = b.checkInDate || (first ? String(first.date).slice(0, 10) : null);
        let outStr = b.checkOutDate || null;
        if (!outStr && last) {
          if (last.checkOut) {
            outStr = new Date(last.checkOut).toISOString().slice(0, 10);
          } else if (last.date) {
            const [y, m, d] = String(last.date).slice(0, 10).split('-').map(Number);
            outStr = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
          }
        }
        await b.update({
          bookingNumber: b.bookingNumber || `BRK-${String(b.id).padStart(6, '0')}`,
          ...(inStr ? { checkInDate: inStr } : {}),
          ...(outStr ? { checkOutDate: outStr } : {}),
        });
      }
    }

    if (db.promoCodes) {
      await db.promoCodes.findOrCreate({
        where: { code: 'BREAK2026' },
        defaults: {
          title: 'Break Launch 2026',
          description: '15% OFF Luxury Farms & Desert Retreats across the UAE',
          discountType: 'percentage',
          discountValue: 15,
          minBookingAmount: 0,
          maxDiscount: 500,
          startDate: new Date('2026-01-01T00:00:00.000Z'),
          endDate: new Date('2027-12-31T23:59:59.000Z'),
          usageLimit: 1000,
          usedCount: 0,
          status: 'Active',
        },
      });
    }
  } catch (err) {
    console.error('[ensureSchema] Error syncing schema:', err.message);
  }
}

module.exports = ensureSchema;
