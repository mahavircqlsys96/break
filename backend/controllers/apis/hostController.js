const envfile = process.env;
const helper = require('../../helpers/helper');
const { Validator } = require('node-input-validator');
const { Op } = require('sequelize');
const db = require('../../models');
const sequelize = require("sequelize");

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
  chatRoom,
  messages,
  cms,
  notifications,
  contactUs,
  reviews,
  reportUser,
  propertiesAnimals,
  propertyCalendar
} = db;
module.exports = {
  hostHome: async (req, res) => {
    try {
      const user = req.auth;

      // --------------------------------------------------
      // Get Properties
      // --------------------------------------------------
      const propertiesList = await properties.findAll({
        where: {
          deletedAt: null,
        },
        attributes: {
          include: [
            [
              db.sequelize.literal(`(
              SELECT IFNULL(ROUND(AVG(rating),1),0)
              FROM reviews
              WHERE reviews.propertyId = properties.id
            )`),
              "avgRating",
            ],
            [
              db.sequelize.literal(`(
        SELECT COUNT(*)
        FROM reviews
        WHERE reviews.propertyId = properties.id
      )`),
              "ratingCount",
            ],

          ]


        },

        include: [
          {
            model: propertyTypes,
            as: "propertyType",
            attributes: [
              "id",
              "title",
              "icon",
              "status",
            ],
            required: false,
          },

          {
            model: propertiesPhotos,
            as: "propertiesPhotos",
            attributes: [
              "id",
              "image",
            ],
            required: false,
          },

          {
            model: propertiesKeyAmenities,
            as: "propertiesKeyAmenities",
            attributes: [
              "id",
              "amenitiesId",
            ],
            required: false,

            include: [
              {
                model: amenities,
                as: "amenity",
                attributes: [
                  "id",
                  "title",
                  "icon",
                  "status",
                ],
                required: false,
              },
            ],
          },

          {
            model: propertiesAnimals,
            as: "propertiesAnimals",
            attributes: [
              "id",
              "animalId",
            ],
            required: false,

            include: [
              {
                model: friendlyAnimals,
                as: "friendlyAnimals",
                attributes: [
                  "id",
                  "title",
                  "image",
                ],
                required: false,
              },
            ],
          },
        ],

        order: [
          ["id", "DESC"],
        ],
        limit: 10
      });

      return helper.success(
        res,
        "Properties fetched successfully",
        propertiesList
      );

    } catch (error) {
      console.log("GET PROPERTIES ERROR:", error);

      return helper.error(res, error);
    }
  },

  getProviderProfile: async (req, res) => {
    try {
      const providerId = req.query.providerId || req.auth.id;

      const provider = await users.findOne({
        where: {
          id: providerId,
          // isProvider: 1,
        },

        attributes: {
          exclude: [
            "password",
            "resetToken",
            "resetTokenExpiry",
            "fcmToken",
          ],
          include: [
            [
              sequelize.literal(`(
              SELECT COUNT(*)
              FROM posts
              WHERE posts.userId = users.id
            )`),
              "postCount",
            ],

            [
              sequelize.literal(`(
              SELECT COUNT(*)
              FROM followers
              WHERE followers.followingId = users.id
            )`),
              "followerCount",
            ],

            [
              sequelize.literal(`(
              SELECT COUNT(*)
              FROM followers
              WHERE followers.followerId = users.id
            )`),
              "followingCount",
            ],

            [
              sequelize.literal(`(
              SELECT COUNT(*)
              FROM followers
              WHERE followers.followingId = users.id
              AND followers.followerId = ${req.auth ? req.auth.id : 0}
            )`),
              "isFollow",
            ],
            [
              sequelize.literal(`(
              SELECT COUNT(*)
              FROM bookings
              WHERE bookings.providerId = users.id
            )`),
              "bookingCount",
            ],

            [
              sequelize.literal(`0`),
              "avgRating",
            ],
          ],
        },

        include: [
          {
            model: portfolio_images,
            as: "portfolioImages",
            attributes: ["id", "imageUrl"],
            required: false,
          },
          {
            model: provider_verifications,
            as: "verifications",
            attributes: [
              "id",
              "documentType",
              "documentImage",
              "verificationStatus",
            ],
            required: false,
          },
        ],
      });

      if (!provider) {
        return helper.failed(res, "Provider not found");
      }

      let categoryData = await user_categories.findAll({
        where: { userId: provider.id },
        attributes: ["id", "categoryId", "isPrimary"],
        include: [
          {
            model: services_categories,
            as: "categories",
            attributes: ["id", "categoryName", "image"]
          }
        ]
      });
      const userPosts = await posts.findAll({
        where: { userId: provider.id, status: 'active', type: 'publish' },
        // attributes: ['id'],
        include: [
          {
            model: post_media,
            as: "postMedia",
            attributes: ["id", "mediaUrl", "type", "thumbnail"],
            required: false,
          }
        ],
        order: [['createdAt', 'DESC']]
      });

      const obj = provider.toJSON();
      obj.categories = categoryData;
      obj.posts = userPosts;

      return helper.success(
        res,
        "Provider profile fetched successfully",
        obj
      );
    } catch (error) {
      console.log(error);
      return helper.error(res, "Something went wrong");
    }
  },
  getProvidersList: async (req, res) => {
    try {
      const page = parseInt(req.query.page) || 1;
      const limit = parseInt(req.query.limit) || 10;
      const offset = (page - 1) * limit;

      const Op = db.Sequelize.Op;

      const {
        searchKey,
        minPrice,
        maxPrice,
        minRating,
        categoryIds,
        isAvailable,
        latitude,
        longitude,
        radius
      } = req.query;

      // =========================
      // BASE CONDITION
      // =========================
      let whereCondition = {
        status: 'active',
        role: 'user',
        isProvider: 1,
        providerStatus: "approved"
      };

      // =========================
      // SEARCH FILTER
      // =========================
      if (searchKey?.trim()) {
        whereCondition[Op.or] = [
          { name: { [Op.like]: `%${searchKey}%` } },
          { userName: { [Op.like]: `%${searchKey}%` } },
          { email: { [Op.like]: `%${searchKey}%` } }
        ];
      }

      // =========================
      // PRICE FILTER
      // =========================
      if (minPrice || maxPrice) {
        whereCondition.hourlyPrice = {};
        if (minPrice) whereCondition.hourlyPrice[Op.gte] = Number(minPrice);
        if (maxPrice) whereCondition.hourlyPrice[Op.lte] = Number(maxPrice);
      }

      // =========================
      // AVAILABILITY FILTER
      // =========================
      if (isAvailable === "1") {
        // whereCondition.isOnline = 1; // isOnline column does not exist in users table
      }

      // =========================
      // DISTANCE CALCULATION
      // =========================
      let distanceQuery = null;
      let havingCondition = null;

      if (latitude && longitude && radius) {
        distanceQuery = `
        (
          6371 * acos(
            cos(radians(${latitude}))
            * cos(radians(users.latitude))
            * cos(radians(users.longitude) - radians(${longitude}))
            + sin(radians(${latitude}))
            * sin(radians(users.latitude))
          )
        )
      `;

        havingCondition = db.sequelize.literal(`distance <= ${radius}`);
      }

      // =========================
      // CATEGORY FILTER
      // =========================
      let include = [];

      if (categoryIds) {
        include.push({
          model: db.user_categories,
          as: "userCategories",
          required: true,
          where: {
            categoryId: {
              [Op.in]: Array.isArray(categoryIds)
                ? categoryIds
                : categoryIds.split(',')
            }
          }
        });
      } else {
        include.push({
          model: db.user_categories,
          as: "userCategories",
          required: false
        });
      }

      // =========================
      // MAIN QUERY
      // =========================
      let findProviders = await users.findAll({
        where: whereCondition,

        attributes: [
          'id',
          'bio',
          'about',
          'hourlyPrice',
          'profileImageProvider',
          'name',
          'email',
          'userName',
          'countryCode',
          'phone',

          ...(distanceQuery ? [
            [db.sequelize.literal(distanceQuery), "distance"]
          ] : []),

          [
            db.sequelize.literal(`(
            SELECT IFNULL(ROUND(AVG(rating),1),0)
            FROM rating
            WHERE rating.providerId = users.id
          )`),
            "providerAvgRating"
          ]
        ],

        include,

        group: ['users.id'],

        having: havingCondition || undefined,

        order: distanceQuery
          ? [[db.sequelize.literal("distance"), "ASC"]]
          : [['id', 'DESC']],

        limit,
        offset
      });

      return helper.success(res, 'Providers list fetched successfully', {
        providers: findProviders,
        pagination: {
          page,
          limit,
          searchKey,
          hasNextPage: findProviders.length === limit
        }
      });

    } catch (error) {
      console.log("getProvidersList error:", error);
      return helper.error(res, 'Something went wrong');
    }
  },
  providerDetail: async (req, res) => {
    try {
      const { id } = req.params;
      const findProvider = await users.findOne({
        where: { id, role: 'user', isProvider: 1, providerStatus: "approved" },

        attributes: {
          exclude: ['password', 'fcmToken', 'deviceType', 'socialId', 'loginType', 'resetToken', 'resetTokenExpiry', 'customerId', 'isNotification', 'walletAmount', 'totalEarning', 'pendingAmount', 'withdrawnAmount', 'isWalletFrozen', 'referralCode', 'referredBy', 'admin_commission', 'govt_tax', 'contact_email', 'contact_phone', 'withdrawal_fees', 'country_fees', 'promotional_fee_waivers', 'supported_currencies', 'tax_rules', 'payout_providers', 'otp', 'otpVerify', 'isProfileComplete', 'createdAt', 'updatedAt', 'deletedAt'],
          include: [
            [
              db.sequelize.literal(`(
              SELECT IFNULL(ROUND(AVG(rating),1),0)
              FROM rating
              WHERE rating.providerId = users.id
            )`),
              "avgRating",
            ],


          ],
        },
        include: [
          {
            model: db.user_categories,
            as: "userCategories",
            required: false,
            include: [
              {
                model: services_categories,
                as: "category",
                attributes: ["id", "categoryName", "image"],
              },
            ],
          },
          {
            model: portfolio_images,
            as: "portfolioImages",
            attributes: ["id", "imageUrl"],
            required: false,
          },
        ]
      });
      if (!findProvider) {
        return helper.failed(res, "Provider not found");
      }
      return helper.success(res, "Provider detail fetched successfully", findProvider);
    } catch (error) {
      console.log("providerDetail error:", error);
      return helper.error(res, 'Something went wrong');
    }
  },
  addProviderCategory: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        categoryName: 'required',
        // description: 'required',
      });
      const matched = await v.check();
      if (!matched) {
        return helper.failed(res, v.errors);
      }

      const { categoryName, description } = req.body;
      const userId = req.auth.id;

      let image = null;
      if (req.files && req.files.image) {
        image = await helper.fileUpload(req.files.image, 'categories');
      }

      const newCategory = await services_categories.create({
        categoryName,
        description: description || "",
        approvalStatus: 'pending',
        userId: userId,
        status: 0,
        image
      });

      // Category is created as pending. User will select it from the list after it is approved by the admin.

      return helper.success(res, "Category added successfully. Waiting for admin approval.", newCategory);
    } catch (error) {
      console.log("addProviderCategory error:", error);
      return helper.error(res, 'Something went wrong');
    }
  },

  submitVerification: async (req, res) => {
    try {
      const typeAliases = {
        Emirates_ID: 'Emirates ID',
        emirates_id: 'Emirates ID',
        UAE_Pass: 'UAE Pass',
        uae_pass: 'UAE Pass',
        passport: 'Passport',
      };
      const rawType = req.body.idDocumentType || req.body.idType;
      const normalizedType = typeAliases[rawType] || rawType;
      req.body.idDocumentType = normalizedType;

      const v = new Validator(req.body, {
        idDocumentType: 'required|in:Emirates ID,Passport,UAE Pass',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const userId = req.auth.id;
      const idDocumentType = normalizedType;
      const idDocumentNumber = req.body.idDocumentNumber || req.body.idNumber || null;
      const rawExpiry =
        req.body.idDocumentExpiry ||
        req.body.idExpiryDate ||
        req.body.expiryDate ||
        null;
      const idDocumentExpiry =
        rawExpiry && String(rawExpiry).trim() ? String(rawExpiry).trim() : null;

      let idDocumentFront = null;
      let idDocumentBack = null;
      let selfieImage = null;

      if (idDocumentType !== 'UAE Pass') {
        if (!idDocumentNumber || !String(idDocumentNumber).trim()) {
          return helper.failed(res, 'Document number is required for Emirates ID and Passport verification');
        }
        if (!idDocumentExpiry || !/^\d{4}-\d{2}-\d{2}$/.test(idDocumentExpiry)) {
          return helper.failed(res, 'Valid document expiry date (YYYY-MM-DD) is required');
        }

        idDocumentFront = req.body.idDocumentFront || null;
        idDocumentBack = req.body.idDocumentBack || null;
        selfieImage =
          req.body.selfieImage ||
          req.body.selfie ||
          req.body.idDocumentSelfie ||
          null;

        if (req.files && req.files.idDocumentFront) {
          idDocumentFront = await helper.fileUpload(req.files.idDocumentFront, 'verification');
        }
        if (req.files && req.files.idDocumentBack) {
          idDocumentBack = await helper.fileUpload(req.files.idDocumentBack, 'verification');
        }

        const selfieFile =
          req.files &&
          (req.files.selfieImage || req.files.selfie || req.files.idDocumentSelfie);
        if (selfieFile) {
          selfieImage = await helper.fileUpload(selfieFile, 'verification');
        }

        if (!idDocumentFront) {
          return helper.failed(
            res,
            idDocumentType === 'Passport'
              ? 'Passport bio page photo (idDocumentFront) is required'
              : 'Emirates ID front photo (idDocumentFront) is required'
          );
        }
        if (idDocumentType === 'Emirates ID' && !idDocumentBack) {
          return helper.failed(res, 'Emirates ID back photo (idDocumentBack) is required');
        }
        if (!selfieImage) {
          return helper.failed(
            res,
            'Selfie image is required for Emirates ID and Passport verification'
          );
        }
      }

      let updateData = {
        idDocumentType,
        idDocumentNumber,
        idDocumentExpiry: idDocumentType === 'UAE Pass' ? null : idDocumentExpiry,
        idDocumentFront,
        idDocumentBack,
        selfieImage,
        verificationStatus: idDocumentType === 'UAE Pass' ? 'Verified' : 'Pending',
        verificationNotes: null,
        verifiedAt: null,
      };

      if (idDocumentType === 'UAE Pass') {
        updateData.verifiedAt = new Date();
        updateData.idDocumentNumber = idDocumentNumber || `UAE-PASS-${userId}`;
      }

      await users.update(updateData, { where: { id: userId } });

      const updated = await users.findOne({
        where: { id: userId },
        attributes: [
          'id',
          'idDocumentType',
          'idDocumentNumber',
          'idDocumentExpiry',
          'idDocumentFront',
          'idDocumentBack',
          'selfieImage',
          'verificationStatus',
          'verifiedAt'
        ]
      });

      return helper.success(
        res,
        idDocumentType === 'UAE Pass' ? 'Identity verified with UAE Pass' : 'Identity verification submitted for review',
        updated
      );
    } catch (error) {
      console.log('submitVerification error:', error);
      return helper.error(res, error);
    }
  },

  submitPayoutAccount: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        accountHolderName: 'required|minLength:2|maxLength:100',
        bankName: 'required|minLength:2|maxLength:100',
        iban: 'required|minLength:15|maxLength:34',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const userId = req.auth.id;
      const { accountHolderName, bankName, iban, trn } = req.body;

      // Clean and normalize IBAN
      const cleanIban = String(iban).replace(/\s+/g, '').toUpperCase();
      if (!cleanIban.startsWith('AE')) {
        return helper.failed(res, 'UAE IBAN must begin with AE');
      }

      const updateData = {
        accountHolderName,
        bankName,
        iban: cleanIban,
        trn: trn || null,
        payoutStatus: 'Pending',
      };

      await users.update(updateData, { where: { id: userId } });

      return helper.success(res, 'Payout account details submitted successfully', {
        accountHolderName,
        bankName,
        iban: cleanIban,
        trn: trn || null,
        payoutStatus: 'Pending',
      });
    } catch (error) {
      console.log('submitPayoutAccount error:', error);
      return helper.error(res, error);
    }
  },

  submitHolidayHomePermit: async (req, res) => {
    try {
      req.body.holidayHomePermitNumber =
        req.body.holidayHomePermitNumber || req.body.permitNumber || '';
      req.body.holidayHomePermitExpiry =
        req.body.holidayHomePermitExpiry || req.body.expiryDate || req.body.permitExpiry || '';

      const v = new Validator(req.body, {
        holidayHomePermitNumber: 'required|minLength:3|maxLength:50',
        holidayHomePermitExpiry: 'required|dateFormat:YYYY-MM-DD',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const userId = req.auth.id;
      const { holidayHomePermitNumber, holidayHomePermitExpiry, propertyId } = req.body;

      let holidayHomePermitDoc =
        req.body.holidayHomePermitDoc || req.body.permitDoc || null;
      const permitFile =
        req.files &&
        (req.files.permitDoc || req.files.holidayHomePermitDoc || req.files.document || req.files.file);
      if (permitFile) {
        holidayHomePermitDoc = await helper.fileUpload(permitFile, 'permits');
      }

      if (!holidayHomePermitDoc) {
        return helper.failed(res, 'Holiday home permit document file (permitDoc) is required');
      }

      await users.update({
        holidayHomePermitNumber: String(holidayHomePermitNumber).trim(),
        holidayHomePermitDoc,
        holidayHomePermitExpiry,
        holidayHomePermitStatus: 'Pending',
      }, { where: { id: userId } });

      if (propertyId) {
        await properties.update({
          holidayHomePermitNumber: String(holidayHomePermitNumber).trim(),
          holidayHomePermitDoc,
          permitStatus: 'Pending',
        }, { where: { id: propertyId, hostId: userId } });
      }

      return helper.success(res, 'Holiday home permit submitted for review', {
        holidayHomePermitNumber: String(holidayHomePermitNumber).trim(),
        holidayHomePermitDoc: helper.toImageUrl(req, holidayHomePermitDoc),
        holidayHomePermitExpiry,
        holidayHomePermitStatus: 'Pending',
      });
    } catch (error) {
      console.log('submitHolidayHomePermit error:', error);
      return helper.error(res, error);
    }
  },

  getOnboardingProgress: async (req, res) => {
    try {
      const userId = req.auth.id;
      const user = await users.findOne({ where: { id: userId } });
      if (!user) return helper.failed(res, 'User not found');

      const hostProps = await properties.findAll({
        where: { hostId: userId, deletedAt: null },
      });

      const hasListing = hostProps.length > 0;
      const hasActiveListing = hostProps.some(p => p.status === 'Active');
      const isIdentityVerified = user.verificationStatus === 'Verified';
      const isPayoutAdded = user.payoutStatus === 'Verified' || (user.payoutStatus === 'Pending' && !!user.iban);
      const isPermitUploaded = user.holidayHomePermitStatus === 'Approved' || (user.holidayHomePermitStatus === 'Pending' && !!user.holidayHomePermitNumber);
      const hasPricedProperty = hostProps.some(p => parseFloat(p.price) > 0);
      const hasCalendarSet = hasListing;

      const steps = [
        {
          step: 1,
          key: 'listing',
          title: 'Listing',
          description: hasActiveListing ? 'Listing approved & active' : (hasListing ? 'In review - usually within 2 working days' : 'Create your first listing'),
          status: hasActiveListing ? 'approved' : (hasListing ? 'in_review' : 'pending'),
          completed: hasActiveListing || hasListing,
          required: false,
        },
        {
          step: 2,
          key: 'identity',
          title: 'Verify your identity',
          description: user.idDocumentType ? `${user.idDocumentType} (${user.verificationStatus})` : 'Emirates ID or passport',
          status: user.verificationStatus,
          documentType: user.idDocumentType,
          completed: isIdentityVerified,
          required: true,
        },
        {
          step: 3,
          key: 'payout',
          title: 'Add payout account',
          description: user.bankName ? `${user.bankName} (${user.payoutStatus})` : 'Where we send your earnings',
          status: user.payoutStatus,
          bankName: user.bankName,
          completed: isPayoutAdded,
          required: true,
        },
        {
          step: 4,
          key: 'permit',
          title: 'Upload holiday home permit',
          description: user.holidayHomePermitNumber ? `Permit #${user.holidayHomePermitNumber}` : 'Needed to keep your listing live',
          status: user.holidayHomePermitStatus,
          permitNumber: user.holidayHomePermitNumber,
          completed: isPermitUploaded,
          required: true,
        },
        {
          step: 5,
          key: 'pricing',
          title: 'Pricing',
          description: hasPricedProperty ? 'Nightly price configured' : 'Set your nightly price',
          status: hasPricedProperty ? 'completed' : 'pending',
          completed: hasPricedProperty,
          required: true,
        },
        {
          step: 6,
          key: 'calendar',
          title: 'Calendar & check-in',
          description: hasCalendarSet ? 'Availability and arrival guide configured' : 'Availability and arrival guide',
          status: hasCalendarSet ? 'completed' : 'pending',
          completed: hasCalendarSet,
          required: true,
        },
      ];

      const completedCount = steps.filter(s => s.completed).length;

      return helper.success(res, 'Host onboarding progress fetched', {
        completedCount,
        totalCount: 6,
        progressLabel: `${completedCount} of 6 done`,
        summaryText: completedCount === 6 ? 'All steps completed! You are ready to host.' : 'Complete the required steps to receive payouts.',
        canReceivePayouts: isIdentityVerified && isPayoutAdded,
        canAcceptBookings: hasActiveListing && hasPricedProperty,
        steps,
      });
    } catch (error) {
      console.log('getOnboardingProgress error:', error);
      return helper.error(res, error);
    }
  },

  getUaeBanks: async (req, res) => {
    try {
      const banks = [
        { id: 'enbd', name: 'Emirates NBD', code: 'EBI' },
        { id: 'adcb', name: 'Abu Dhabi Commercial Bank (ADCB)', code: 'ADC' },
        { id: 'fab', name: 'First Abu Dhabi Bank (FAB)', code: 'FGB' },
        { id: 'dib', name: 'Dubai Islamic Bank (DIB)', code: 'DUI' },
        { id: 'mashreq', name: 'Mashreq Bank', code: 'MSQ' },
        { id: 'adib', name: 'Abu Dhabi Islamic Bank (ADIB)', code: 'ADI' },
        { id: 'rakbank', name: 'RAKBANK (National Bank of Ras Al-Khaimah)', code: 'RAK' },
        { id: 'cbd', name: 'Commercial Bank of Dubai (CBD)', code: 'CBD' },
        { id: 'ei', name: 'Emirates Islamic', code: 'EIB' },
        { id: 'sib', name: 'Sharjah Islamic Bank', code: 'NBS' }
      ];
      return helper.success(res, 'UAE Banks list', banks);
    } catch (error) {
      return helper.error(res, error);
    }
  },

  getHostSupport: async (req, res) => {
    try {
      const support = {
        title: 'Host support',
        searchPlaceholder: 'Search help for hosts',
        categories: [
          { id: 'bookings', title: 'Bookings & guests', icon: 'calendar' },
          { id: 'payouts', title: 'Payouts & fees', icon: 'credit-card' },
          { id: 'listings', title: 'Listing & calendar', icon: 'layout-grid' },
          { id: 'safety', title: 'Safety & incidents', icon: 'shield-check' },
        ],
        reportGuest: {
          title: 'Report a guest',
          subtitle: 'Damage, rule-breaking or safety issues'
        },
        contact: {
          title: 'Talk to the host team',
          hours: '24/7 in English and Arabic',
          phone: '+971 4 800 27325',
          email: 'support@break.ae',
          chatAvailable: true,
        }
      };
      return helper.success(res, 'Host support information', support);
    } catch (error) {
      return helper.error(res, error);
    }
  },

  /**
   * Read Host Calendar: base price, blocked dates, price overrides, and booked dates.
   */
  getHostCalendar: async (req, res) => {
    try {
      const hostId = req.auth.id;
      const propertyId = Number(req.params.propertyId || req.query.propertyId);
      if (!propertyId) return helper.failed(res, 'propertyId is required');

      const property = await properties.findOne({
        where: { id: propertyId, deletedAt: null },
      });
      if (!property) return helper.failed(res, 'Property not found');
      if (req.auth.role !== 'Admin' && Number(property.hostId) !== Number(hostId)) {
        return helper.forbidden(res, 'Access denied to this property calendar');
      }

      const { startDate, endDate } = req.query;
      const dateFilter = {};
      if (startDate && endDate) {
        dateFilter[Op.between] = [startDate, endDate];
      } else if (startDate) {
        dateFilter[Op.gte] = startDate;
      } else if (endDate) {
        dateFilter[Op.lte] = endDate;
      }

      const calWhere = { propertyId };
      if (startDate || endDate) calWhere.date = dateFilter;

      const overrides = await propertyCalendar.findAll({
        where: calWhere,
        order: [['date', 'ASC']],
      });

      const activeBookings = await bookings.findAll({
        where: {
          propertyId,
          status: { [Op.in]: ['Pending', 'Confirmed'] },
        },
        attributes: ['id', 'status'],
      });
      const bookingIds = activeBookings.map((b) => b.id);
      const statusMap = new Map(activeBookings.map((b) => [b.id, b.status]));

      let bookedDates = [];
      if (bookingIds.length > 0) {
        const bDateWhere = { bookingId: bookingIds };
        if (startDate || endDate) bDateWhere.date = dateFilter;
        const rows = await bookingDates.findAll({
          where: bDateWhere,
          attributes: ['date', 'bookingId'],
          order: [['date', 'ASC']],
        });
        bookedDates = rows.map((r) => ({
          date: r.date,
          bookingId: r.bookingId,
          status: statusMap.get(r.bookingId) || 'Confirmed',
        }));
      }

      const blockedDates = overrides
        .filter((o) => o.isBlocked)
        .map((o) => o.date);

      const priceOverrides = overrides
        .filter((o) => o.priceOverride !== null && o.priceOverride !== undefined)
        .map((o) => ({
          date: o.date,
          price: Number(o.priceOverride),
          note: o.note || null,
          isBlocked: Boolean(o.isBlocked),
        }));

      return helper.success(res, 'Host calendar fetched successfully', {
        propertyId,
        basePrice: Number(property.price || 0),
        blockedDates,
        priceOverrides,
        bookedDates,
        entries: overrides,
      });
    } catch (error) {
      console.log('getHostCalendar error:', error);
      return helper.error(res, error);
    }
  },

  /**
   * Save Host Calendar edits: blockedDates, reopenedDates, and priceOverrides.
   */
  updateHostCalendar: async (req, res) => {
    try {
      const hostId = req.auth.id;
      const propertyId = Number(req.params.propertyId || req.body.propertyId);
      if (!propertyId) return helper.failed(res, 'propertyId is required');

      const property = await properties.findOne({
        where: { id: propertyId, deletedAt: null },
      });
      if (!property) return helper.failed(res, 'Property not found');
      if (req.auth.role !== 'Admin' && Number(property.hostId) !== Number(hostId)) {
        return helper.forbidden(res, 'Access denied to this property calendar');
      }

      const blockedDates = Array.isArray(req.body.blockedDates) ? req.body.blockedDates : [];
      const reopenedDates = Array.isArray(req.body.reopenedDates) ? req.body.reopenedDates : [];
      const rawOverrides = req.body.priceOverrides;
      const overridesList = [];

      if (Array.isArray(rawOverrides)) {
        for (const item of rawOverrides) {
          if (item && item.date) {
            overridesList.push({
              date: String(item.date).slice(0, 10),
              price: item.price !== undefined && item.price !== null && item.price !== '' ? Number(item.price) : null,
              note: item.note || null,
            });
          }
        }
      } else if (rawOverrides && typeof rawOverrides === 'object') {
        for (const [dateStr, val] of Object.entries(rawOverrides)) {
          overridesList.push({
            date: String(dateStr).slice(0, 10),
            price: val !== undefined && val !== null && val !== '' ? Number(val) : null,
            note: null,
          });
        }
      }

      // Single/bulk entry fallback: { dates: [...], isBlocked, priceOverride, note }
      if (Array.isArray(req.body.dates)) {
        for (const d of req.body.dates) {
          const dateStr = String(d).slice(0, 10);
          if (req.body.isBlocked === true) blockedDates.push(dateStr);
          if (req.body.isBlocked === false) reopenedDates.push(dateStr);
          if (req.body.priceOverride !== undefined) {
            overridesList.push({
              date: dateStr,
              price: req.body.priceOverride === null || req.body.priceOverride === '' ? null : Number(req.body.priceOverride),
              note: req.body.note || null,
            });
          }
        }
      }

      // Prevent blocking dates that already have active Confirmed/Pending bookings
      if (blockedDates.length > 0) {
        const cleanBlocked = [...new Set(blockedDates.map((d) => String(d).slice(0, 10)))];
        const conflicts = await bookingDates.findAll({
          where: { date: cleanBlocked },
          include: [
            {
              model: bookings,
              as: 'booking',
              where: { propertyId, status: { [Op.in]: ['Pending', 'Confirmed'] } },
              attributes: ['id'],
            },
          ],
        });
        if (conflicts.length > 0) {
          return helper.failed(
            res,
            `Cannot block dates with active bookings: ${conflicts.map((c) => c.date).join(', ')}`
          );
        }
      }

      const t = await propertyCalendar.sequelize.transaction();
      try {
        for (const d of [...new Set(blockedDates.map((x) => String(x).slice(0, 10)))]) {
          const [row, created] = await propertyCalendar.findOrCreate({
            where: { propertyId, date: d },
            defaults: { isBlocked: true, note: req.body.note || null },
            transaction: t,
          });
          if (!created) await row.update({ isBlocked: true }, { transaction: t });
        }

        for (const d of [...new Set(reopenedDates.map((x) => String(x).slice(0, 10)))]) {
          const existing = await propertyCalendar.findOne({
            where: { propertyId, date: d },
            transaction: t,
          });
          if (existing) {
            if (existing.priceOverride === null) {
              await existing.destroy({ transaction: t });
            } else {
              await existing.update({ isBlocked: false }, { transaction: t });
            }
          }
        }

        for (const ov of overridesList) {
          const [row, created] = await propertyCalendar.findOrCreate({
            where: { propertyId, date: ov.date },
            defaults: {
              isBlocked: false,
              priceOverride: ov.price,
              note: ov.note,
            },
            transaction: t,
          });
          if (!created) {
            await row.update(
              {
                priceOverride: ov.price,
                ...(ov.note !== undefined ? { note: ov.note } : {}),
              },
              { transaction: t }
            );
          }
        }

        await t.commit();
      } catch (err) {
        await t.rollback();
        throw err;
      }

      // Return refreshed calendar snapshot
      req.params.propertyId = propertyId;
      return module.exports.getHostCalendar(req, res);
    } catch (error) {
      console.log('updateHostCalendar error:', error);
      return helper.error(res, error);
    }
  },

  /**
   * Real Host Profile & Aggregated Performance Stats.
   */
  getHostProfile: async (req, res) => {
    try {
      const hostId = req.query.hostId ? Number(req.query.hostId) : req.auth.id;
      const host = await users.findOne({
        where: { id: hostId },
        attributes: [
          'id', 'name', 'email', 'countryCode', 'phone', 'image', 'role', 'status',
          'verificationStatus', 'idDocumentType', 'payoutStatus', 'holidayHomePermitStatus',
          'createdAt',
        ],
      });
      if (!host) return helper.failed(res, 'Host not found');

      const hostProps = await properties.findAll({
        where: { hostId, deletedAt: null },
        attributes: ['id', 'status'],
      });
      const propIds = hostProps.map((p) => p.id);

      let totalBookings = 0;
      let confirmedBookings = 0;
      let completedBookings = 0;
      let totalEarnings = 0;

      if (propIds.length > 0) {
        const hostBookings = await bookings.findAll({
          where: { propertyId: propIds },
          attributes: ['id', 'status', 'hostAmount'],
        });
        totalBookings = hostBookings.length;
        confirmedBookings = hostBookings.filter((b) => b.status === 'Confirmed').length;
        completedBookings = hostBookings.filter((b) => b.status === 'Completed').length;
        totalEarnings = hostBookings
          .filter((b) => ['Confirmed', 'Completed'].includes(b.status))
          .reduce((sum, b) => sum + Number(b.hostAmount || 0), 0);
      }

      const reviewStats = await reviews.findOne({
        where: {
          hostId,
          reviewType: 'guest_to_property',
        },
        attributes: [
          [sequelize.fn('IFNULL', sequelize.fn('ROUND', sequelize.fn('AVG', sequelize.col('rating')), 1), 0), 'avgRating'],
          [sequelize.fn('COUNT', sequelize.col('id')), 'totalReviews'],
        ],
        raw: true,
      });

      const hJson = host.toJSON();
      return helper.success(res, 'Host profile and stats fetched', {
        ...hJson,
        image: helper.toImageUrl(req, hJson.image),
        stats: {
          totalProperties: hostProps.length,
          activeProperties: hostProps.filter((p) => p.status === 'Active').length,
          totalBookings,
          confirmedBookings,
          completedBookings,
          totalEarnings: Number(totalEarnings.toFixed(2)),
          avgRating: Number(reviewStats?.avgRating || 0),
          totalReviews: Number(reviewStats?.totalReviews || 0),
          responseRate: 100,
          memberSince: hJson.createdAt,
        },
      });
    } catch (error) {
      console.log('getHostProfile error:', error);
      return helper.error(res, error);
    }
  },

  /**
   * Persist Host Profile Photo.
   */
  updateHostProfilePhoto: async (req, res) => {
    try {
      const userId = req.auth.id;
      const file =
        req.files &&
        (req.files.image || req.files.photo || req.files.avatar || req.files.file);
      if (!file) {
        return helper.failed(res, 'Profile photo file (image) is required');
      }
      const savedPath = await helper.fileUpload(file, 'users');
      await users.update({ image: savedPath }, { where: { id: userId } });

      return helper.success(res, 'Host profile photo updated successfully', {
        image: helper.toImageUrl(req, savedPath),
        path: savedPath,
      });
    } catch (error) {
      console.log('updateHostProfilePhoto error:', error);
      return helper.error(res, error);
    }
  },

  /**
   * List Host Compliance Documents (Identity, Holiday Home Permit, Payout).
   */
  getHostDocuments: async (req, res) => {
    try {
      const userId = req.auth.id;
      const user = await users.findOne({ where: { id: userId } });
      if (!user) return helper.failed(res, 'User not found');

      const hostProperties = await properties.findAll({
        where: { hostId: userId, deletedAt: null },
        attributes: ['id', 'basicInfo', 'holidayHomePermitNumber', 'holidayHomePermitDoc', 'permitStatus'],
      });

      return helper.success(res, 'Host documents fetched successfully', {
        identity: {
          documentType: user.idDocumentType,
          documentNumber: user.idDocumentNumber,
          expiryDate: user.idDocumentExpiry,
          frontUrl: helper.toImageUrl(req, user.idDocumentFront),
          backUrl: helper.toImageUrl(req, user.idDocumentBack),
          selfieUrl: helper.toImageUrl(req, user.selfieImage),
          status: user.verificationStatus,
          notes: user.verificationNotes,
          verifiedAt: user.verifiedAt,
          canReplace: true,
        },
        holidayHomePermit: {
          permitNumber: user.holidayHomePermitNumber,
          expiryDate: user.holidayHomePermitExpiry,
          documentUrl: helper.toImageUrl(req, user.holidayHomePermitDoc),
          status: user.holidayHomePermitStatus,
          propertyPermits: hostProperties.map((p) => ({
            propertyId: p.id,
            propertyName: p.basicInfo,
            permitNumber: p.holidayHomePermitNumber,
            documentUrl: helper.toImageUrl(req, p.holidayHomePermitDoc),
            status: p.permitStatus,
          })),
          canReplace: true,
        },
        payoutAccount: {
          accountHolderName: user.accountHolderName,
          bankName: user.bankName,
          iban: user.iban,
          trn: user.trn,
          status: user.payoutStatus,
          canReplace: true,
        },
      });
    } catch (error) {
      console.log('getHostDocuments error:', error);
      return helper.error(res, error);
    }
  },

  /**
   * Replace an Existing Host Document from Host Documents screen.
   */
  replaceHostDocument: async (req, res) => {
    try {
      const category = String(req.body.documentCategory || req.body.category || '').trim();
      if (category === 'identity') {
        return module.exports.submitVerification(req, res);
      }
      if (category === 'holidayHomePermit' || category === 'permit') {
        return module.exports.submitHolidayHomePermit(req, res);
      }
      if (category === 'payout') {
        return module.exports.submitPayoutAccount(req, res);
      }
      return helper.failed(
        res,
        'Invalid documentCategory. Allowed: identity, holidayHomePermit, payout'
      );
    } catch (error) {
      console.log('replaceHostDocument error:', error);
      return helper.error(res, error);
    }
  },

};
