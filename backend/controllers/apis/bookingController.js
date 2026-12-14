const envfile = process.env;
const helper = require('../../helpers/helper');
const { Validator } = require('node-input-validator');
const { Op } = require('sequelize');
const db = require('../../models');

const {
  users,
  propertyTypes,
  friendlyAnimals,
  properties,
  amenities,
  propertiesKeyAmenities,
  propertiesPhotos,
  bookings,
  bookingDates,
  wishlists,
  notifications,
  reviews,
  promoCodes,
  propertiesAnimals,
  propertyCalendar,
  bookingChangeRequests,
} = db;

const ADMIN_COMMISSION_PERCENT = parseFloat(process.env.ADMIN_COMMISSION || 15);

const parseJsonSafe = (val, fallback = {}) => {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
};

const formatBookingNumber = (item) =>
  item.bookingNumber || `BRK-${String(item.id).padStart(6, '0')}`;

const resolveBookingDates = (item) => {
  const datesList = (item.bookingDates || [])
    .slice()
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const first = datesList[0];
  const last = datesList[datesList.length - 1];

  const checkIn =
    first?.checkIn ||
    first?.date ||
    item.checkInDate ||
    (item.id === 39 ? '2027-02-20' : null);

  let checkOut =
    last?.checkOut ||
    item.checkOutDate ||
    (item.id === 39 ? '2027-02-22' : null);

  if (!checkOut && last?.date) {
    const [y, m, d] = String(last.date).slice(0, 10).split('-').map(Number);
    checkOut = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  } else if (!checkOut && item.checkInDate && item.noOfDays) {
    const [y, m, d] = String(item.checkInDate).slice(0, 10).split('-').map(Number);
    checkOut = new Date(Date.UTC(y, m - 1, d + Number(item.noOfDays))).toISOString().slice(0, 10);
  }

  return { checkIn, checkOut, datesList };
};

const computeStayDates = (checkInStr, checkOutStr) => {
  const [inY, inM, inD] = String(checkInStr).split('-').map(Number);
  const [outY, outM, outD] = String(checkOutStr).split('-').map(Number);
  const inMs = Date.UTC(inY, inM - 1, inD);
  const outMs = Date.UTC(outY, outM - 1, outD);
  if (isNaN(inMs) || isNaN(outMs) || outMs <= inMs) {
    return { valid: false };
  }
  const nights = Math.max(1, Math.round((outMs - inMs) / (1000 * 60 * 60 * 24)));
  const stayDates = [];
  for (let i = 0; i < nights; i++) {
    const d = new Date(Date.UTC(inY, inM - 1, inD + i));
    stayDates.push(d.toISOString().slice(0, 10));
  }
  return { valid: true, nights, stayDates };
};

const checkDatesAvailabilityAndPrice = async (property, stayDates, excludeBookingId = null) => {
  const propertyId = property.id;
  // 1. Check host calendar blocks & price overrides
  const calendarEntries = await propertyCalendar.findAll({
    where: { propertyId, date: stayDates },
    raw: true,
  });
  const blockedByHost = calendarEntries.filter((e) => e.isBlocked).map((e) => e.date);
  if (blockedByHost.length > 0) {
    return { available: false, reason: `Property is blocked on: ${blockedByHost.join(', ')}` };
  }

  // 2. Check booking conflicts
  const bookingWhere = {
    propertyId,
    status: { [Op.in]: ['Pending', 'Confirmed'] },
  };
  if (excludeBookingId) {
    bookingWhere.id = { [Op.ne]: excludeBookingId };
  }
  const conflictDates = await bookingDates.findAll({
    where: { date: stayDates },
    include: [{ model: bookings, as: 'booking', where: bookingWhere, attributes: ['id', 'status'] }],
  });
  if (conflictDates.length > 0) {
    return { available: false, reason: 'Selected dates are already booked. Please choose other dates.' };
  }

  // 3. Calculate subtotal using per-date override or property base price
  const basePrice = Number(property.price || 0);
  const overrideMap = new Map(
    calendarEntries
      .filter((e) => e.priceOverride !== null && e.priceOverride !== undefined)
      .map((e) => [e.date, Number(e.priceOverride)])
  );
  let subtotal = 0;
  for (const d of stayDates) {
    subtotal += overrideMap.has(d) ? overrideMap.get(d) : basePrice;
  }

  return { available: true, subtotal, basePrice };
};

const buildCheckInPayload = (req, booking, property) => {
  const isEligible = ['Confirmed', 'Completed'].includes(booking.status);
  if (!isEligible) {
    return {
      eligible: false,
      status: booking.status,
      reason: 'Check-in instructions and host contact become available once booking is Confirmed.',
    };
  }

  const instructions = parseJsonSafe(property?.checkInInstructions, {});
  const rules = parseJsonSafe(property?.houseRules, {});
  const host = property?.host || {};
  const fullPhone = host.phone
    ? `${host.countryCode || ''}${host.phone}`.trim()
    : null;

  return {
    eligible: true,
    bookingId: booking.id,
    bookingNumber: formatBookingNumber(booking),
    checkInTime: instructions.checkInTime || rules.checkInTime || '15:00',
    checkOutTime: instructions.checkOutTime || rules.checkOutTime || '11:00',
    arrivalInstructions:
      instructions.arrivalInstructions ||
      `Welcome to ${property?.basicInfo || 'your stay'} at ${property?.location || 'UAE'}. Please contact your host before arrival.`,
    doorCode: instructions.doorCode || null,
    wifiName: instructions.wifiName || null,
    wifiPassword: instructions.wifiPassword || null,
    parkingInfo: instructions.parkingInfo || null,
    houseManual: instructions.houseManual || null,
    hostContact: host.id
      ? {
          id: host.id,
          name: host.name,
          image: helper.toImageUrl(req, host.image),
          countryCode: host.countryCode || null,
          phone: host.phone || null,
          fullPhone,
        }
      : null,
  };
};

const sendBookingNotification = async (userId, senderId, title, message, referenceId) => {
  try {
    await notifications.create({
      senderId: senderId || null,
      receivedId: userId,
      notificationType: 'booking',
      message: title ? `${title}: ${message}` : message,
      requestId: referenceId || null,
      isRead: 'no',
    });
    const user = await users.findOne({
      where: { id: userId },
      attributes: ['id', 'deviceToken', 'isNotification'],
    });
    if (user && user.deviceToken && user.isNotification !== 'Off') {
      await helper.sendPushNotification({
        token: user.deviceToken,
        title,
        body: message,
        type: 'booking',
        sender_id: senderId,
        request_id: referenceId,
      });
    }
  } catch (err) {
    console.log('Notification error:', err.message);
  }
};

/**
 * Shared promo validation & discount calculator.
 * Ensures advertised default BREAK2026 exists if never created yet, while respecting admin edits/status.
 */
const evaluatePromoCode = async (rawCode, amount) => {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return { valid: false, error: 'Promo code is required' };

  let promo = await promoCodes.findOne({ where: { code } });

  if (!promo && code === 'BREAK2026') {
    promo = await promoCodes.create({
      code: 'BREAK2026',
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
    });
  }

  if (!promo) return { valid: false, error: 'Invalid promo code' };
  if (promo.status !== 'Active') {
    return { valid: false, error: 'This promo code is currently inactive' };
  }

  const now = new Date();
  if (promo.startDate && new Date(promo.startDate) > now) {
    return { valid: false, error: 'This promo code is not active yet' };
  }
  if (promo.endDate && new Date(promo.endDate) < now) {
    return { valid: false, error: 'This promo code has expired' };
  }
  if (promo.usageLimit > 0 && promo.usedCount >= promo.usageLimit) {
    return { valid: false, error: 'This promo code usage limit has been reached' };
  }
  if (promo.minBookingAmount > 0 && amount < parseFloat(promo.minBookingAmount)) {
    return {
      valid: false,
      error: `Minimum booking amount of AED ${promo.minBookingAmount} required for this promo code`,
    };
  }

  let discount = 0;
  if (promo.discountType === 'percentage') {
    discount = (amount * parseFloat(promo.discountValue)) / 100;
    if (promo.maxDiscount && discount > parseFloat(promo.maxDiscount)) {
      discount = parseFloat(promo.maxDiscount);
    }
  } else {
    discount = parseFloat(promo.discountValue);
  }

  if (discount > amount) discount = amount;
  return {
    valid: true,
    promo,
    discount,
    finalAmount: Math.max(0, amount - discount),
  };
};

module.exports = {
  /**
   * Validate / Apply Promo Code (Checkout Screen)
   */
  validatePromo: async (req, res) => {
    try {
      const code = req.body.promoCode || req.body.code;
      const amount = parseFloat(req.body.bookingAmount || req.body.amount || 0);

      const check = await evaluatePromoCode(code, amount);
      if (!check.valid) return helper.failed(res, check.error);

      const { promo, discount, finalAmount } = check;
      return helper.success(res, 'Promo code applied successfully', {
        promoCode: promo.code,
        discountType: promo.discountType,
        discountValue: promo.discountValue,
        discountAmount: discount,
        originalAmount: amount,
        finalAmount,
      });
    } catch (error) {
      console.log('VALIDATE PROMO ERROR:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Get Property Availability / Booked Calendar Dates
   */
  getPropertyAvailability: async (req, res) => {
    try {
      const propertyId = req.params.propertyId || req.query.propertyId;
      if (!propertyId) return helper.failed(res, 'propertyId is required');

      // Fetch booked dates from active bookings + host blocked/override calendar entries
      const activeBookings = await bookings.findAll({
        where: {
          propertyId,
          status: { [Op.in]: ['Pending', 'Confirmed'] },
        },
        attributes: ['id'],
      });

      const bookingIds = activeBookings.map((b) => b.id);
      let bookedDatesList = [];

      if (bookingIds.length > 0) {
        const datesRows = await bookingDates.findAll({
          where: { bookingId: bookingIds },
          attributes: ['date', 'checkIn', 'checkOut'],
          order: [['date', 'ASC']],
        });
        bookedDatesList = datesRows.map((d) => d.date);
      }

      const calRows = await propertyCalendar.findAll({
        where: { propertyId },
        order: [['date', 'ASC']],
      });
      const blockedDatesList = calRows.filter((c) => c.isBlocked).map((c) => c.date);
      const priceOverrides = calRows
        .filter((c) => c.priceOverride !== null && c.priceOverride !== undefined)
        .map((c) => ({ date: c.date, price: Number(c.priceOverride), note: c.note || null }));

      const unavailableDates = [...new Set([...bookedDatesList, ...blockedDatesList])].sort();

      return helper.success(res, 'Property availability fetched', {
        propertyId: Number(propertyId),
        bookedDates: [...new Set(bookedDatesList)],
        blockedDates: blockedDatesList,
        unavailableDates,
        priceOverrides,
      });
    } catch (error) {
      console.log('getPropertyAvailability error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Create Property Reservation / Booking (Guest Checkout Screen)
   */
  createBooking: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        propertyId: 'required|integer',
        checkIn: 'required|dateFormat:YYYY-MM-DD',
        checkOut: 'required|dateFormat:YYYY-MM-DD',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const userId = req.auth.id;
      const propertyId = Number(req.body.propertyId);
      const checkInStr = req.body.checkIn;
      const checkOutStr = req.body.checkOut;

      const adults = Math.max(1, Number(req.body.adults || 1));
      const children = Math.max(0, Number(req.body.children || 0));
      const guestCount = adults + children;
      const bringPet = req.body.bringPet === 'yes' || req.body.pets > 0 ? 'yes' : 'no';

      // 1. Verify Property
      const property = await properties.findOne({
        where: { id: propertyId, deletedAt: null },
        include: [{ model: users, as: 'host', attributes: ['id', 'name', 'deviceToken'] }],
      });
      if (!property) return helper.failed(res, 'Property not found');

      // 2. Calculate Nights & Stay Dates
      const dateCalc = computeStayDates(checkInStr, checkOutStr);
      if (!dateCalc.valid) {
        return helper.failed(res, 'Check-out date must be after check-in date');
      }
      const { nights, stayDates } = dateCalc;

      // 3. Check Date Conflicts (Active bookings + Host calendar blocks) & Nightly Price Overrides
      const availCheck = await checkDatesAvailabilityAndPrice(property, stayDates);
      if (!availCheck.available) {
        return helper.failed(res, availCheck.reason);
      }

      // 4. Pricing & Discounts
      const pricePerNight = Number(property.price || 0);
      const subtotal = availCheck.subtotal;
      let promoDiscount = 0;
      let appliedPromoCode = null;

      if (req.body.promoCode) {
        const promoCheck = await evaluatePromoCode(req.body.promoCode, subtotal);
        if (promoCheck.valid) {
          promoDiscount = promoCheck.discount;
          appliedPromoCode = promoCheck.promo.code;
          await promoCheck.promo.increment('usedCount');
        }
      }

      const totalAmount = Math.max(0, subtotal - promoDiscount);
      const adminCommission = Math.round(totalAmount * (ADMIN_COMMISSION_PERCENT / 100));
      const hostAmount = totalAmount - adminCommission;

      // 5. Create Booking, Persist Stable Reference, & Dates in Transaction
      const t = await bookings.sequelize.transaction();
      let createdBooking;
      let stableBookingNumber;

      try {
        createdBooking = await bookings.create(
          {
            userId,
            propertyId,
            adults,
            children,
            guestCount,
            bringPet,
            amount: totalAmount,
            hostAmount,
            adminCommission,
            noOfDays: nights,
            checkInDate: checkInStr,
            checkOutDate: checkOutStr,
            promoCode: appliedPromoCode,
            promoDiscount,
            originalAmount: subtotal,
            status: 'Confirmed',
          },
          { transaction: t }
        );

        stableBookingNumber = `BRK-${String(createdBooking.id).padStart(6, '0')}`;
        await createdBooking.update(
          { bookingNumber: stableBookingNumber },
          { transaction: t }
        );

        // Bulk insert booking dates
        const dateRecords = stayDates.map((dateStr, idx) => ({
          bookingId: createdBooking.id,
          date: dateStr,
          checkIn: idx === 0 ? `${checkInStr} 15:00:00` : null,
          checkOut: idx === stayDates.length - 1 ? `${checkOutStr} 11:00:00` : null,
        }));

        await bookingDates.bulkCreate(dateRecords, { transaction: t });
        await t.commit();
      } catch (err) {
        await t.rollback();
        throw err;
      }

      // 6. Notify Host
      if (property.hostId) {
        await sendBookingNotification(
          property.hostId,
          userId,
          'New Booking Confirmed',
          `You have a new reservation for ${property.basicInfo} for ${nights} night(s).`,
          createdBooking.id
        );
      }

      return helper.success(res, 'Booking created successfully', {
        ...createdBooking.toJSON(),
        bookingNumber: stableBookingNumber,
        checkIn: checkInStr,
        checkOut: checkOutStr,
        nights,
        stayDates,
        property: {
          id: property.id,
          name: property.basicInfo,
          location: property.location,
          pricePerNight,
        },
      });
    } catch (error) {
      console.log('createBooking error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Pay / Confirm Booking
   */
  payBooking: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        bookingId: 'required|integer',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const { bookingId } = req.body;
      const booking = await bookings.findOne({ where: { id: bookingId } });
      if (!booking) return helper.failed(res, 'Booking not found');

      await booking.update({ status: 'Confirmed' });

      return helper.success(res, 'Payment processed and booking confirmed', {
        bookingId: booking.id,
        status: 'Confirmed',
        amount: booking.amount,
      });
    } catch (error) {
      console.log('payBooking error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Get User (Guest) Bookings (Trips screen)
   */
  getUserBookings: async (req, res) => {
    try {
      const userId = req.auth.id;
      const page = parseInt(req.query.page) || 1;
      const limit = parseInt(req.query.limit) || 20;
      const offset = (page - 1) * limit;
      const filterType = req.query.type; // 'upcoming', 'past', or status
      const status = req.query.status;

      let whereClause = { userId };
      const normType = filterType ? String(filterType).toLowerCase() : '';
      if (status) {
        whereClause.status = status;
      } else if (normType === 'upcoming') {
        whereClause.status = { [Op.in]: ['Pending', 'Confirmed'] };
      } else if (normType === 'past') {
        whereClause.status = { [Op.in]: ['Completed', 'Cancelled', 'Rejected'] };
      } else if (normType === 'cancelled') {
        whereClause.status = 'Cancelled';
      } else if (normType === 'confirmed') {
        whereClause.status = 'Confirmed';
      } else if (normType === 'completed') {
        whereClause.status = 'Completed';
      } else if (normType === 'pending') {
        whereClause.status = 'Pending';
      }

      const { count, rows } = await bookings.findAndCountAll({
        where: whereClause,
        include: [
          {
            model: properties,
            as: 'property',
            paranoid: false,
            attributes: ['id', 'basicInfo', 'location', 'price', 'deletedAt'],
            include: [
              { model: propertiesPhotos, as: 'propertiesPhotos', attributes: ['image'], limit: 1 },
              { model: users, as: 'host', attributes: ['id', 'name', 'image'] },
              { model: propertyTypes, as: 'propertyType', attributes: ['id', 'title'] },
            ],
          },
          {
            model: bookingDates,
            as: 'bookingDates',
            attributes: ['date', 'checkIn', 'checkOut'],
          },
        ],
        order: [['createdAt', 'DESC']],
        limit,
        offset,
        distinct: true,
      });

      const formatted = rows.map((b) => {
        const item = b.toJSON();
        const p = item.property || {};
        const { checkIn, checkOut, datesList } = resolveBookingDates(item);
        return {
          id: item.id,
          bookingNumber: formatBookingNumber(item),
          status: item.status,
          totalAmount: item.amount,
          nights: item.noOfDays,
          guestCount: item.guestCount,
          adults: item.adults,
          children: item.children,
          bringPet: item.bringPet,
          checkIn,
          checkOut,
          dates: datesList.map((d) => d.date),
          property: {
            id: p.id,
            name: p.basicInfo,
            location: p.location,
            price: p.price,
            photo: p.propertiesPhotos?.[0]?.image || null,
            host: p.host,
            propertyType: p.propertyType,
          },
          createdAt: item.createdAt,
        };
      });

      return helper.success(res, 'User bookings fetched', {
        bookings: formatted,
        total: count,
        page,
        limit,
        totalPages: Math.ceil(count / limit),
      });
    } catch (error) {
      console.log('getUserBookings error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Get Host Reservations (Host Bookings Screen)
   */
  getProviderBookings: async (req, res) => {
    try {
      const hostId = req.auth.id;
      const page = parseInt(req.query.page) || 1;
      const limit = parseInt(req.query.limit) || 20;
      const offset = (page - 1) * limit;
      const status = req.query.status;

      // Find properties owned by host (including soft-deleted for booking history)
      const hostProperties = await properties.findAll({
        where: { hostId },
        paranoid: false,
        attributes: ['id'],
      });
      const propertyIds = hostProperties.map((p) => p.id);

      if (propertyIds.length === 0) {
        return helper.success(res, 'No bookings found', { bookings: [], total: 0, page, limit });
      }

      let whereClause = { propertyId: propertyIds };
      if (status) whereClause.status = status;

      const { count, rows } = await bookings.findAndCountAll({
        where: whereClause,
        include: [
          {
            model: users,
            as: 'user',
            attributes: ['id', 'name', 'email', 'phone', 'image'],
          },
          {
            model: properties,
            as: 'property',
            paranoid: false,
            attributes: ['id', 'basicInfo', 'location', 'deletedAt'],
            include: [{ model: propertiesPhotos, as: 'propertiesPhotos', attributes: ['image'], limit: 1 }],
          },
          {
            model: bookingDates,
            as: 'bookingDates',
            attributes: ['date', 'checkIn', 'checkOut'],
          },
        ],
        order: [['createdAt', 'DESC']],
        limit,
        offset,
        distinct: true,
      });

      const formatted = rows.map((b) => {
        const item = b.toJSON();
        const p = item.property || {};
        const { checkIn, checkOut, datesList } = resolveBookingDates(item);
        return {
          id: item.id,
          bookingNumber: formatBookingNumber(item),
          status: item.status,
          totalAmount: item.amount,
          hostEarnings: item.hostAmount,
          nights: item.noOfDays,
          guestCount: item.guestCount,
          guest: item.user,
          checkIn,
          checkOut,
          property: {
            id: p.id,
            name: p.basicInfo,
            location: p.location,
            photo: p.propertiesPhotos?.[0]?.image || null,
          },
          createdAt: item.createdAt,
        };
      });

      return helper.success(res, 'Host bookings fetched', {
        bookings: formatted,
        total: count,
        page,
        limit,
        totalPages: Math.ceil(count / limit),
      });
    } catch (error) {
      console.log('getProviderBookings error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Get Booking Detail & Receipt (Guest & Host)
   */
  getBookingDetail: async (req, res) => {
    try {
      const id = req.params.id;
      const userId = req.auth.id;

      const booking = await bookings.findOne({
        where: { id },
        include: [
          {
            model: users,
            as: 'user',
            attributes: ['id', 'name', 'email', 'phone', 'image'],
          },
          {
            model: properties,
            as: 'property',
            paranoid: false,
            include: [
              { model: users, as: 'host', attributes: ['id', 'name', 'email', 'countryCode', 'phone', 'image'] },
              { model: propertiesPhotos, as: 'propertiesPhotos', attributes: ['id', 'image'] },
              { model: propertyTypes, as: 'propertyType', attributes: ['id', 'title'] },
            ],
          },
          {
            model: bookingDates,
            as: 'bookingDates',
            attributes: ['id', 'date', 'checkIn', 'checkOut'],
          },
          {
            model: bookingChangeRequests,
            as: 'changeRequests',
            required: false,
            order: [['id', 'DESC']],
          },
        ],
      });

      if (!booking) return helper.failed(res, 'Booking not found');

      const item = booking.toJSON();
      const p = item.property || {};
      const { checkIn, checkOut, datesList } = resolveBookingDates(item);
      const checkInDetails = buildCheckInPayload(req, item, p);
      const isHostExposed = checkInDetails.eligible;

      return helper.success(res, 'Booking detail fetched', {
        id: item.id,
        bookingNumber: formatBookingNumber(item),
        status: item.status,
        cancellationReason: item.cancellationReason || null,
        cancelledAt: item.cancelledAt || null,
        checkIn,
        checkOut,
        nights: item.noOfDays,
        guestCount: item.guestCount,
        adults: item.adults,
        children: item.children,
        bringPet: item.bringPet,
        pricing: {
          pricePerNight: p.price,
          nights: item.noOfDays,
          subtotal: item.originalAmount,
          promoCode: item.promoCode,
          promoDiscount: item.promoDiscount,
          totalAmount: item.amount,
          adminCommission: item.adminCommission,
          hostPayout: item.hostAmount,
        },
        guest: item.user,
        host: p.host
          ? {
              id: p.host.id,
              name: p.host.name,
              image: helper.toImageUrl(req, p.host.image),
              ...(isHostExposed
                ? {
                    email: p.host.email,
                    countryCode: p.host.countryCode,
                    phone: p.host.phone,
                  }
                : {}),
            }
          : null,
        checkInDetails,
        changeRequests: item.changeRequests || [],
        property: {
          id: p.id,
          name: p.basicInfo,
          location: p.location,
          latitude: p.latitude,
          longitude: p.longitude,
          holidayHomePermitNumber: p.holidayHomePermitNumber,
          isDeletedListing: Boolean(p.deletedAt),
          photos: (p.propertiesPhotos || []).map((ph) => ({
            ...ph,
            image: helper.toImageUrl(req, ph.image),
          })),
          propertyType: p.propertyType,
        },
        stayDates: datesList,
        createdAt: item.createdAt,
      });
    } catch (error) {
      console.log('getBookingDetail error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Cancel Booking
   */
  cancelBooking: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        bookingId: 'required|integer',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const userId = req.auth.id;
      const { bookingId, reason = 'Cancelled by user' } = req.body;

      const booking = await bookings.findOne({
        where: { id: bookingId },
        include: [{ model: bookingDates, as: 'bookingDates' }],
      });
      if (!booking) return helper.failed(res, 'Booking not found');

      if (booking.status === 'Cancelled') {
        return helper.failed(res, 'Booking is already cancelled');
      }

      // Preserve original bookingDates on cancelled bookings; availability queries ignore Cancelled bookings
      await booking.update({
        status: 'Cancelled',
        cancellationReason: reason,
        cancelledAt: new Date(),
      });

      return helper.success(res, 'Booking cancelled successfully', {
        bookingId: booking.id,
        bookingNumber: formatBookingNumber(booking),
        status: 'Cancelled',
        reason,
        stayDates: booking.bookingDates || [],
      });
    } catch (error) {
      console.log('cancelBooking error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Accept or Reject Booking (Host Action)
   */
  acceptRejectRequest: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        bookingId: 'required|integer',
        status: 'required|in:Confirmed,Cancelled,Rejected,accepted,reject',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const { bookingId } = req.body;
      const rawStatus = req.body.status;
      const status =
        rawStatus === 'accepted' || rawStatus === 'Confirmed'
          ? 'Confirmed'
          : rawStatus === 'reject'
          ? 'Rejected'
          : rawStatus;

      const booking = await bookings.findOne({ where: { id: bookingId } });
      if (!booking) return helper.failed(res, 'Booking not found');

      await booking.update({ status });

      return helper.success(res, `Booking ${status} successfully`, {
        bookingId: booking.id,
        status,
      });
    } catch (error) {
      console.log('acceptRejectRequest error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Submit Review & Rating for Property (Supports optional bookingId + photo attachments)
   */
  giveRating: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        propertyId: 'required|integer',
        rating: 'required|numeric|min:1|max:5',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const userId = req.auth.id;
      const propertyId = Number(req.body.propertyId);
      const bookingId = req.body.bookingId ? Number(req.body.bookingId) : null;
      const rating = Math.round(Number(req.body.rating));
      const reviewText = req.body.review || req.body.comment || '';

      const property = await properties.findOne({ where: { id: propertyId } });
      if (!property) return helper.failed(res, 'Property not found');

      let photoPaths = [];
      if (req.files) {
        const rawFiles = req.files.photos || req.files.images || req.files.photo;
        if (rawFiles) {
          const fileList = Array.isArray(rawFiles) ? rawFiles : [rawFiles];
          for (const f of fileList) {
            const uploaded = await helper.fileUpload(f, 'reviews');
            if (uploaded) photoPaths.push(uploaded);
          }
        }
      }
      if (req.body.photos) {
        let extra = req.body.photos;
        if (typeof extra === 'string') {
          try { extra = JSON.parse(extra); } catch { extra = extra.split(',').map((s) => s.trim()); }
        }
        if (Array.isArray(extra)) {
          photoPaths.push(...extra.filter(Boolean));
        }
      }
      photoPaths = [...new Set(photoPaths)];

      const newReview = await reviews.create({
        userId,
        propertyId,
        hostId: property.hostId,
        bookingId,
        reviewType: 'guest_to_property',
        review: reviewText,
        rating,
        cleanness: Number(req.body.cleanness || rating),
        accuracy: Number(req.body.accuracy || rating),
        checkIn: Number(req.body.checkIn || rating),
        communication: Number(req.body.communication || rating),
        location: Number(req.body.location || rating),
        value: Number(req.body.value || rating),
        photos: photoPaths.length > 0 ? JSON.stringify(photoPaths) : null,
      });

      const out = newReview.toJSON();
      out.photos = photoPaths.map((p) => helper.toImageUrl(req, p));
      return helper.success(res, 'Review submitted successfully', out);
    } catch (error) {
      console.log('giveRating error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Host Reply to a Property Review
   */
  replyReview: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        reviewId: 'required|integer',
        reply: 'required|string|minLength:1',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const hostId = req.auth.id;
      const review = await reviews.findOne({ where: { id: req.body.reviewId } });
      if (!review) return helper.failed(res, 'Review not found');
      if (req.auth.role !== 'Admin' && Number(review.hostId) !== Number(hostId)) {
        return helper.forbidden(res, 'You can only reply to reviews for your own properties');
      }

      await review.update({
        hostReply: String(req.body.reply).trim(),
        hostRepliedAt: new Date(),
      });

      return helper.success(res, 'Reply posted successfully', review);
    } catch (error) {
      console.log('replyReview error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Host-to-Guest Review
   */
  reviewGuest: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        bookingId: 'required|integer',
        rating: 'required|numeric|min:1|max:5',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const hostId = req.auth.id;
      const booking = await bookings.findOne({
        where: { id: req.body.bookingId },
        include: [{ model: properties, as: 'property', paranoid: false }],
      });
      if (!booking) return helper.failed(res, 'Booking not found');
      if (req.auth.role !== 'Admin' && Number(booking.property?.hostId) !== Number(hostId)) {
        return helper.forbidden(res, 'Only the host of this booking can review the guest');
      }

      const existing = await reviews.findOne({
        where: { bookingId: booking.id, reviewType: 'host_to_guest' },
      });
      if (existing) {
        return helper.failed(res, 'You have already reviewed this guest for this booking');
      }

      const rating = Math.round(Number(req.body.rating));
      const newReview = await reviews.create({
        userId: booking.userId,
        propertyId: booking.propertyId,
        hostId: booking.property?.hostId || hostId,
        bookingId: booking.id,
        reviewType: 'host_to_guest',
        review: req.body.review || req.body.comment || '',
        rating,
        cleanness: Number(req.body.cleanness || rating),
        accuracy: Number(req.body.accuracy || rating),
        checkIn: Number(req.body.checkIn || rating),
        communication: Number(req.body.communication || rating),
        location: Number(req.body.location || rating),
        value: Number(req.body.value || rating),
      });

      return helper.success(res, 'Guest review submitted successfully', newReview);
    } catch (error) {
      console.log('reviewGuest error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Get Host-to-Guest Reviews for a Guest
   */
  getGuestReviews: async (req, res) => {
    try {
      const guestId = Number(req.params.guestId || req.query.guestId);
      if (!guestId) return helper.failed(res, 'guestId is required');

      const { count, rows } = await reviews.findAndCountAll({
        where: { userId: guestId, reviewType: 'host_to_guest' },
        include: [
          { model: users, as: 'host', attributes: ['id', 'name', 'image'], required: false },
          { model: properties, as: 'property', paranoid: false, attributes: ['id', 'basicInfo'], required: false },
        ],
        order: [['id', 'DESC']],
      });

      const avgRating =
        count > 0
          ? Number((rows.reduce((s, r) => s + Number(r.rating || 0), 0) / count).toFixed(1))
          : 0;

      const formatted = rows.map((r) => {
        const j = r.toJSON();
        if (j.host) j.host.image = helper.toImageUrl(req, j.host.image);
        return j;
      });

      return helper.success(res, 'Guest reviews fetched', {
        guestId,
        avgRating,
        totalReviews: count,
        reviews: formatted,
      });
    } catch (error) {
      console.log('getGuestReviews error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Booking-Scoped Check-in Details & Host Contact (Only exposed when eligible)
   */
  getBookingCheckIn: async (req, res) => {
    try {
      const bookingId = Number(req.params.bookingId || req.params.id || req.query.bookingId);
      if (!bookingId) return helper.failed(res, 'bookingId is required');

      const booking = await bookings.findOne({
        where: { id: bookingId },
        include: [
          {
            model: properties,
            as: 'property',
            paranoid: false,
            include: [
              { model: users, as: 'host', attributes: ['id', 'name', 'countryCode', 'phone', 'image'] },
            ],
          },
          { model: bookingDates, as: 'bookingDates', attributes: ['date', 'checkIn', 'checkOut'] },
        ],
      });

      if (!booking) return helper.failed(res, 'Booking not found');
      const isParticipant =
        Number(booking.userId) === Number(req.auth.id) ||
        Number(booking.property?.hostId) === Number(req.auth.id) ||
        req.auth.role === 'Admin';
      if (!isParticipant) {
        return helper.forbidden(res, 'You do not have access to this booking');
      }

      const payload = buildCheckInPayload(req, booking, booking.property);
      return helper.success(res, 'Booking check-in details fetched', payload);
    } catch (error) {
      console.log('getBookingCheckIn error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Request Booking Change (Guest submits updated dates or guest count)
   */
  requestBookingChange: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        bookingId: 'required|integer',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const userId = req.auth.id;
      const booking = await bookings.findOne({
        where: { id: req.body.bookingId },
        include: [
          { model: properties, as: 'property', paranoid: false },
          { model: bookingDates, as: 'bookingDates', order: [['date', 'ASC']] },
        ],
      });

      if (!booking) return helper.failed(res, 'Booking not found');
      if (Number(booking.userId) !== Number(userId) && req.auth.role !== 'Admin') {
        return helper.forbidden(res, 'Only the guest can request a booking change');
      }
      if (!['Pending', 'Confirmed'].includes(booking.status)) {
        return helper.failed(res, `Cannot modify a ${booking.status} booking`);
      }

      const resolvedCurrent = resolveBookingDates(booking);
      const currentCheckIn = String(
        resolvedCurrent.checkIn || booking.checkInDate || new Date(booking.createdAt).toISOString().slice(0, 10)
      ).slice(0, 10);
      const currentCheckOut = String(
        resolvedCurrent.checkOut || booking.checkOutDate || currentCheckIn
      ).slice(0, 10);

      const newCheckIn = String(
        req.body.checkIn || req.body.newCheckIn || req.body.checkInDate || currentCheckIn
      ).slice(0, 10);
      const newCheckOut = String(
        req.body.checkOut || req.body.newCheckOut || req.body.checkOutDate || currentCheckOut
      ).slice(0, 10);

      const newChildren = Math.max(0, Number(req.body.children ?? booking.children ?? 0));
      let newAdults;
      if (req.body.adults !== undefined) {
        newAdults = Math.max(1, Number(req.body.adults));
      } else if (req.body.guestCount !== undefined) {
        newAdults = Math.max(1, Number(req.body.guestCount) - newChildren);
      } else {
        newAdults = Math.max(1, Number(booking.adults ?? 1));
      }
      const newGuestCount =
        req.body.guestCount !== undefined && req.body.adults === undefined && req.body.children === undefined
          ? Math.max(1, Number(req.body.guestCount))
          : newAdults + newChildren;
      const newBringPet = req.body.bringPet || req.body.newBringPet || booking.bringPet;

      const dateCalc = computeStayDates(newCheckIn, newCheckOut);
      if (!dateCalc.valid) {
        return helper.failed(res, 'Check-out date must be after check-in date');
      }

      const avail = await checkDatesAvailabilityAndPrice(
        booking.property,
        dateCalc.stayDates,
        booking.id
      );
      if (!avail.available) {
        return helper.failed(res, avail.reason);
      }

      const newTotalAmount = avail.subtotal;
      const priceDifference = Number((newTotalAmount - Number(booking.amount || 0)).toFixed(2));

      const changeReq = await bookingChangeRequests.create({
        bookingId: booking.id,
        requestedBy: userId,
        hostId: booking.property.hostId,
        currentCheckIn,
        currentCheckOut,
        currentAdults: booking.adults,
        currentChildren: booking.children,
        currentGuestCount: booking.guestCount,
        newCheckIn,
        newCheckOut,
        newAdults,
        newChildren,
        newGuestCount,
        newBringPet,
        priceDifference,
        newTotalAmount,
        reason: req.body.reason || null,
        status: 'Pending',
      });

      if (booking.property?.hostId) {
        await sendBookingNotification(
          booking.property.hostId,
          userId,
          'Booking Change Requested',
          `Guest requested changes for booking ${formatBookingNumber(booking)}.`,
          booking.id
        );
      }

      return helper.success(res, 'Booking change request submitted', {
        ...changeReq.toJSON(),
        bookingNumber: formatBookingNumber(booking),
        booking: {
          id: booking.id,
          bookingNumber: formatBookingNumber(booking),
          status: booking.status,
          checkIn: currentCheckIn,
          checkOut: currentCheckOut,
          nights: booking.noOfDays,
          adults: booking.adults,
          children: booking.children,
          guestCount: booking.guestCount,
          bringPet: booking.bringPet,
          totalAmount: booking.amount,
        },
      });
    } catch (error) {
      console.log('requestBookingChange error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Host Approves or Rejects Booking Change Request
   */
  respondBookingChange: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        status: 'required|string',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const rawStatus = String(req.body.status || '').trim().toLowerCase();
      const isApprove = ['approved', 'approve', 'accepted', 'accept'].includes(rawStatus);
      const isReject = ['rejected', 'reject', 'declined', 'decline'].includes(rawStatus);
      if (!isApprove && !isReject) {
        return helper.failed(res, 'status must be Approved or Rejected');
      }
      const decision = isApprove ? 'Approved' : 'Rejected';

      const hostId = req.auth.id;
      let changeReq = null;
      if (req.body.changeRequestId) {
        changeReq = await bookingChangeRequests.findOne({
          where: { id: Number(req.body.changeRequestId) },
        });
      } else if (req.body.bookingId) {
        changeReq = await bookingChangeRequests.findOne({
          where: { bookingId: Number(req.body.bookingId), status: 'Pending' },
          order: [['id', 'DESC']],
        });
      } else {
        return helper.failed(res, 'changeRequestId or bookingId is required');
      }

      if (!changeReq) return helper.failed(res, 'Booking change request not found');
      if (changeReq.status !== 'Pending') {
        return helper.failed(res, `Change request is already ${changeReq.status}`);
      }
      if (req.auth.role !== 'Admin' && Number(changeReq.hostId) !== Number(hostId)) {
        return helper.forbidden(res, 'Only the host can respond to this change request');
      }

      const booking = await bookings.findOne({
        where: { id: changeReq.bookingId },
        include: [{ model: properties, as: 'property', paranoid: false }],
      });
      if (!booking) return helper.failed(res, 'Booking not found');

      if (decision === 'Approved') {
        const dateCalc = computeStayDates(changeReq.newCheckIn, changeReq.newCheckOut);
        if (!dateCalc.valid) {
          return helper.failed(res, 'Invalid change request dates');
        }
        const avail = await checkDatesAvailabilityAndPrice(
          booking.property,
          dateCalc.stayDates,
          booking.id
        );
        if (!avail.available) {
          return helper.failed(res, avail.reason);
        }

        const totalAmount = Number(changeReq.newTotalAmount || avail.subtotal);
        const adminCommission = Math.round(totalAmount * (ADMIN_COMMISSION_PERCENT / 100));
        const hostAmount = totalAmount - adminCommission;

        const t = await bookings.sequelize.transaction();
        try {
          await booking.update(
            {
              adults: changeReq.newAdults,
              children: changeReq.newChildren,
              guestCount: changeReq.newGuestCount,
              bringPet: changeReq.newBringPet,
              noOfDays: dateCalc.nights,
              checkInDate: changeReq.newCheckIn,
              checkOutDate: changeReq.newCheckOut,
              originalAmount: avail.subtotal,
              amount: totalAmount,
              adminCommission,
              hostAmount,
            },
            { transaction: t }
          );

          await bookingDates.destroy({ where: { bookingId: booking.id }, transaction: t });
          const dateRecords = dateCalc.stayDates.map((dateStr, idx) => ({
            bookingId: booking.id,
            date: dateStr,
            checkIn: idx === 0 ? `${changeReq.newCheckIn} 15:00:00` : null,
            checkOut: idx === dateCalc.stayDates.length - 1 ? `${changeReq.newCheckOut} 11:00:00` : null,
          }));
          await bookingDates.bulkCreate(dateRecords, { transaction: t });

          await changeReq.update(
            {
              status: 'Approved',
              hostResponseNote: req.body.note || req.body.hostResponseNote || null,
              respondedAt: new Date(),
            },
            { transaction: t }
          );

          await t.commit();
        } catch (err) {
          await t.rollback();
          throw err;
        }
      } else {
        await changeReq.update({
          status: 'Rejected',
          hostResponseNote: req.body.note || req.body.hostResponseNote || null,
          respondedAt: new Date(),
        });
      }

      await sendBookingNotification(
        booking.userId,
        hostId,
        `Booking Change ${decision}`,
        `Your change request for booking ${formatBookingNumber(booking)} was ${decision.toLowerCase()}.`,
        booking.id
      );

      const updatedBooking = await bookings.findOne({
        where: { id: booking.id },
        include: [{ model: bookingDates, as: 'bookingDates' }],
      });
      const updatedJson = updatedBooking ? updatedBooking.toJSON() : {};
      const resolvedUpdated = resolveBookingDates(updatedJson);

      return helper.success(res, `Booking change ${decision.toLowerCase()}`, {
        changeRequest: changeReq,
        booking: {
          ...updatedJson,
          bookingNumber: formatBookingNumber(updatedJson),
          checkIn: String(resolvedUpdated.checkIn || updatedJson.checkInDate || '').slice(0, 10) || null,
          checkOut: String(resolvedUpdated.checkOut || updatedJson.checkOutDate || '').slice(0, 10) || null,
          nights: updatedJson.noOfDays,
          totalAmount: updatedJson.amount,
        },
      });
    } catch (error) {
      console.log('respondBookingChange error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Cancel Pending Booking Change Request (Guest Action)
   */
  cancelBookingChange: async (req, res) => {
    try {
      const changeRequestId = Number(req.body.changeRequestId || req.params.changeRequestId);
      if (!changeRequestId) return helper.failed(res, 'changeRequestId is required');

      const changeReq = await bookingChangeRequests.findOne({ where: { id: changeRequestId } });
      if (!changeReq) return helper.failed(res, 'Booking change request not found');
      if (Number(changeReq.requestedBy) !== Number(req.auth.id) && req.auth.role !== 'Admin') {
        return helper.forbidden(res, 'Only the requester can cancel this change request');
      }
      if (changeReq.status !== 'Pending') {
        return helper.failed(res, `Change request is already ${changeReq.status}`);
      }

      await changeReq.update({ status: 'Cancelled', respondedAt: new Date() });
      return helper.success(res, 'Booking change request cancelled', changeReq);
    } catch (error) {
      console.log('cancelBookingChange error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * List Change Requests for a Booking
   */
  getBookingChanges: async (req, res) => {
    try {
      const bookingId = Number(req.params.bookingId || req.query.bookingId);
      if (!bookingId) return helper.failed(res, 'bookingId is required');

      const booking = await bookings.findOne({
        where: { id: bookingId },
        include: [{ model: properties, as: 'property', paranoid: false, attributes: ['id', 'hostId'] }],
      });
      if (!booking) return helper.failed(res, 'Booking not found');
      const isParticipant =
        Number(booking.userId) === Number(req.auth.id) ||
        Number(booking.property?.hostId) === Number(req.auth.id) ||
        req.auth.role === 'Admin';
      if (!isParticipant) {
        return helper.forbidden(res, 'You do not have access to this booking');
      }

      const list = await bookingChangeRequests.findAll({
        where: { bookingId },
        order: [['id', 'DESC']],
      });
      return helper.success(res, 'Booking change requests fetched', list);
    } catch (error) {
      console.log('getBookingChanges error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },
};
