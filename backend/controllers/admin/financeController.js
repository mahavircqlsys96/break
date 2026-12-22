const db = require('../../models');
const { Op } = require('sequelize');
const helper = require('../../helpers/helper');

const { bookings, users, properties } = db;

const VALID_PAYOUT_STATUSES = ['scheduled', 'processing', 'paid', 'on_hold'];

const formatBookingCode = (b) =>
  b.bookingNumber || `BRK-${String(b.id).padStart(6, '0')}`;

const getMonthBounds = (yearMonth) => {
  const [y, m] = yearMonth.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999));
  return { start: start.toISOString(), end: end.toISOString(), startDate: start, endDate: end };
};

const paginateAndFilter = (rows, query, searchExtractors, filtersMap) => {
  let items = rows;
  const search = String(query.search || '').trim().toLowerCase();
  if (search) {
    items = items.filter((it) =>
      searchExtractors.some((fn) => String(fn(it) ?? '').toLowerCase().includes(search))
    );
  }
  for (const [key, fn] of Object.entries(filtersMap)) {
    const val = query[key];
    if (val && val !== 'all' && val !== '') {
      items = items.filter((it) => fn(it, String(val)));
    }
  }
  if (query.sortBy) {
    const dir = String(query.sortDir || 'desc').toLowerCase() === 'asc' ? 1 : -1;
    const key = query.sortBy;
    items = [...items].sort((a, b) => (a[key] === b[key] ? 0 : a[key] > b[key] ? dir : -dir));
  }

  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const pageSize = Math.max(1, Math.min(100, parseInt(query.pageSize || query.limit, 10) || 10));
  const total = items.length;
  const offset = (page - 1) * pageSize;

  return {
    items: items.slice(offset, offset + pageSize),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
};

module.exports = {
  /**
   * GET /admin/transactions
   * Returns guest payments and refunds derived from bookings in the flat shape expected by PaymentsPage.
   */
  transactions: async (req, res) => {
    try {
      const rows = await bookings.findAll({
        include: [
          { model: users, as: 'user', attributes: ['id', 'name', 'email'], required: false },
        ],
        order: [['createdAt', 'DESC'], ['id', 'DESC']],
      });

      const txList = [];
      for (const b of rows) {
        const item = typeof b.toJSON === 'function' ? b.toJSON() : b;
        const bookingCode = formatBookingCode(item);
        const guestName = item.user?.name || 'Guest';
        const method = item.paymentMethod || 'card';
        const amount = Number(item.amount || 0);
        const payStatus = item.status === 'Pending' ? 'pending' : 'succeeded';

        txList.push({
          id: `t_pay_${item.id}`,
          bookingId: item.id,
          bookingCode,
          guestId: item.userId,
          guestName,
          type: 'payment',
          amount,
          method,
          status: payStatus,
          createdAt: item.createdAt,
        });

        if (item.status === 'Cancelled' || item.status === 'Rejected') {
          txList.push({
            id: `t_ref_${item.id}`,
            bookingId: item.id,
            bookingCode,
            guestId: item.userId,
            guestName,
            type: 'refund',
            amount,
            method,
            status: 'succeeded',
            createdAt: item.cancelledAt || item.updatedAt || item.createdAt,
          });
        }
      }

      txList.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

      const result = paginateAndFilter(
        txList,
        req.query,
        [(t) => t.bookingCode, (t) => t.guestName],
        {
          type: (t, val) => t.type === val,
          method: (t, val) => t.method === val,
          status: (t, val) => t.status === val,
        }
      );

      return res.status(200).json({
        success: true,
        code: 200,
        message: 'Transactions fetched successfully',
        ...result,
      });
    } catch (error) {
      console.error('admin transactions error:', error);
      return helper.error(res, 'Failed to fetch transactions');
    }
  },

  /**
   * GET /admin/payouts
   * Groups Confirmed & Completed bookings by (hostId, YYYY-MM) for Host Payouts tab.
   */
  payouts: async (req, res) => {
    try {
      const rows = await bookings.findAll({
        where: { status: { [Op.in]: ['Confirmed', 'Completed'] } },
        include: [
          {
            model: properties,
            as: 'property',
            paranoid: false,
            attributes: ['id', 'hostId'],
            include: [
              { model: users, as: 'host', attributes: ['id', 'name', 'email'], required: false },
            ],
            required: false,
          },
        ],
        order: [['createdAt', 'DESC']],
      });

      const grouped = new Map();

      for (const b of rows) {
        const item = typeof b.toJSON === 'function' ? b.toJSON() : b;
        const hostId = item.property?.hostId;
        if (!hostId) continue;

        const dt = new Date(item.createdAt || Date.now());
        const yearMonth = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
        const key = `${hostId}_${yearMonth}`;

        if (!grouped.has(key)) {
          const bounds = getMonthBounds(yearMonth);
          grouped.set(key, {
            id: `po_${hostId}_${yearMonth.replace('-', '_')}`,
            hostId,
            hostName: item.property?.host?.name || `Host #${hostId}`,
            periodStart: bounds.start,
            periodEnd: bounds.end,
            bookings: 0,
            commission: 0,
            amount: 0,
            statuses: new Set(),
            paidDates: [],
          });
        }

        const bucket = grouped.get(key);
        bucket.bookings += 1;
        bucket.commission = Number((bucket.commission + Number(item.adminCommission || 0)).toFixed(2));
        bucket.amount = Number((bucket.amount + Number(item.hostAmount || 0)).toFixed(2));
        bucket.statuses.add(item.payoutStatus || 'scheduled');
        if (item.payoutPaidAt) bucket.paidDates.push(new Date(item.payoutPaidAt).getTime());
      }

      const payoutList = [...grouped.values()]
        .map((g) => {
          let status = 'scheduled';
          if (g.statuses.has('on_hold')) status = 'on_hold';
          else if (g.statuses.has('processing')) status = 'processing';
          else if (g.statuses.size === 1 && g.statuses.has('paid')) status = 'paid';

          const paidAt =
            status === 'paid' && g.paidDates.length > 0
              ? new Date(Math.max(...g.paidDates)).toISOString()
              : undefined;

          return {
            id: g.id,
            hostId: g.hostId,
            hostName: g.hostName,
            periodStart: g.periodStart,
            periodEnd: g.periodEnd,
            bookings: g.bookings,
            commission: g.commission,
            amount: g.amount,
            status,
            ...(paidAt ? { paidAt } : {}),
          };
        })
        .sort((a, b) => b.periodStart.localeCompare(a.periodStart));

      const result = paginateAndFilter(
        payoutList,
        req.query,
        [(p) => p.hostName],
        {
          status: (p, val) => p.status === val,
        }
      );

      return res.status(200).json({
        success: true,
        code: 200,
        message: 'Payouts fetched successfully',
        ...result,
      });
    } catch (error) {
      console.error('admin payouts error:', error);
      return helper.error(res, 'Failed to fetch payouts');
    }
  },

  /**
   * PATCH /admin/payouts/:id
   * Updates payout status ('scheduled' | 'processing' | 'paid' | 'on_hold') for a host+month bucket.
   */
  setPayoutStatus: async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const status = String(req.body.status || '').trim();
      if (!VALID_PAYOUT_STATUSES.includes(status)) {
        return helper.failed(res, `Invalid status. Allowed: ${VALID_PAYOUT_STATUSES.join(', ')}`);
      }

      const match = id.match(/^po_(\d+)_(\d{4})_(\d{2})$/);
      if (!match) {
        return helper.failed(res, 'Invalid payout id format');
      }
      const hostId = Number(match[1]);
      const yearMonth = `${match[2]}-${match[3]}`;
      const bounds = getMonthBounds(yearMonth);

      const hostProps = await properties.findAll({
        where: { hostId },
        paranoid: false,
        attributes: ['id'],
        raw: true,
      });
      const propIds = hostProps.map((p) => p.id);
      if (propIds.length === 0) {
        return helper.failed(res, 'No host properties found for payout');
      }

      const paidAt = status === 'paid' ? new Date() : null;
      await bookings.update(
        { payoutStatus: status, payoutPaidAt: paidAt },
        {
          where: {
            propertyId: { [Op.in]: propIds },
            status: { [Op.in]: ['Confirmed', 'Completed'] },
            createdAt: { [Op.between]: [bounds.startDate, bounds.endDate] },
          },
        }
      );

      return res.status(200).json({
        success: true,
        code: 200,
        message: 'Payout status updated successfully',
        id,
        hostId,
        status,
        ...(paidAt ? { paidAt: paidAt.toISOString() } : {}),
      });
    } catch (error) {
      console.error('admin setPayoutStatus error:', error);
      return helper.error(res, 'Failed to update payout status');
    }
  },
};
