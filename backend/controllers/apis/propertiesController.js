const envfile = process.env;
const helper = require('../../helpers/helper');
const { Validator } = require('node-input-validator');
const { Op, fn, col } = require('sequelize');
const db = require('../../models');
const { users,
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
  propertiesAnimals } = db;
const { v4: uuidv4 } = require('uuid');

const parseJsonSafe = (val, fallback = null) => {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
};

const formatReviewPhotos = (req, rawPhotos) => {
  const arr = parseJsonSafe(rawPhotos, []);
  if (!Array.isArray(arr)) return [];
  return arr.map((p) => helper.toImageUrl(req, p)).filter(Boolean);
};

const formatPropertyAssetUrls = (req, item) => {
  const prop = item && typeof item.toJSON === 'function' ? item.toJSON() : { ...item };
  if (prop.propertyType && prop.propertyType.icon) {
    prop.propertyType.icon = helper.toImageUrl(req, prop.propertyType.icon);
  }
  if (Array.isArray(prop.propertiesPhotos)) {
    prop.propertiesPhotos = prop.propertiesPhotos.map((ph) => ({
      ...ph,
      image: helper.toImageUrl(req, ph.image),
    }));
  }
  if (Array.isArray(prop.propertiesKeyAmenities)) {
    prop.propertiesKeyAmenities = prop.propertiesKeyAmenities.map((k) => {
      if (k.amenity && k.amenity.icon) {
        return { ...k, amenity: { ...k.amenity, icon: helper.toImageUrl(req, k.amenity.icon) } };
      }
      return k;
    });
  }
  if (Array.isArray(prop.propertiesAnimals)) {
    prop.propertiesAnimals = prop.propertiesAnimals.map((a) => {
      if (a.friendlyAnimals && a.friendlyAnimals.image) {
        return {
          ...a,
          friendlyAnimals: {
            ...a.friendlyAnimals,
            image: helper.toImageUrl(req, a.friendlyAnimals.image),
          },
        };
      }
      return a;
    });
  }
  if (Array.isArray(prop.reviews)) {
    prop.reviews = prop.reviews.map((r) => ({
      ...r,
      photos: formatReviewPhotos(req, r.photos),
      user: r.user ? { ...r.user, image: helper.toImageUrl(req, r.user.image) } : r.user,
    }));
  }
  prop.houseRules = parseJsonSafe(prop.houseRules, {
    checkInTime: '15:00',
    checkOutTime: '11:00',
    smokingAllowed: false,
    petsAllowed: false,
    partiesAllowed: false,
  });
  prop.bookingSettings = parseJsonSafe(prop.bookingSettings, {
    instantBook: true,
    minNights: 1,
    maxNights: 30,
    cancellationPolicy: 'Moderate',
  });
  // Never leak private door/wifi codes on public listing responses
  delete prop.checkInInstructions;
  return prop;
};

const filterValidIds = async (model, ids) => {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const rows = await model.findAll({
    where: { id: ids },
    attributes: ['id'],
    raw: true,
  });
  const validSet = new Set(rows.map((r) => Number(r.id)));
  return ids.filter((id) => validSet.has(Number(id)));
};

module.exports = {

  // addProperties: async (req, res) => {
  //   try {
  //     console.log(req.body, "ADD PROPERTY REQUEST");

  //     const v = new Validator(req.body, {
  //       basicInfo: "required|minLength:3|maxLength:255",
  //       propertyTypeId: "required|integer",
  //       description: "required|maxLength:500",
  //       location: "required|maxLength:500",
  //       latitude: "required|numeric",
  //       longitude: "required|numeric",
  //       price: "required|numeric|min:1",
  //       bedroom: "required|integer|min:0",
  //       bathroom: "required|integer|min:1",
  //       guest: "required|integer|min:1",
  //       keyAmenities: "required",
  //       photos: "required",

  //     });

  //     const errors = await helper.checkValidation(v);

  //     if (errors) {
  //       return helper.failed(res, errors);
  //     }

  //     // --------------------------------------------------
  //     // Check authenticated user
  //     // --------------------------------------------------
  //     const user = req.auth;

  //     if (!user) {
  //       return helper.failed(res, "Authentication required.");
  //     }

  //     // if (user.role !== "Host") {
  //     //   return helper.failed(res, "Only hosts can add properties.");
  //     // }

  //     // --------------------------------------------------
  //     // Parse keyAmenities
  //     // Supports:
  //     // [1, 2, 3]
  //     // "[1, 2, 3]"
  //     // --------------------------------------------------
  //     let amenityIds;

  //     try {
  //       amenityIds =
  //         Array.isArray(req.body.keyAmenities)
  //           ? req.body.keyAmenities
  //           : JSON.parse(req.body.keyAmenities);
  //     } catch (parseError) {
  //       return helper.failed(
  //         res,
  //         "keyAmenities must be a valid array."
  //       );
  //     }

  //     if (!Array.isArray(amenityIds)) {
  //       return helper.failed(
  //         res,
  //         "keyAmenities must be an array."
  //       );
  //     }


  //     // --------------------------------------------------
  //     // Parse photos
  //     // Supports:
  //     // ["image1.jpg", "image2.jpg"]
  //     // '["image1.jpg", "image2.jpg"]'
  //     // --------------------------------------------------
  //     let photoUrls;

  //     try {
  //       photoUrls =
  //         Array.isArray(req.body.photos)
  //           ? req.body.photos
  //           : JSON.parse(req.body.photos);
  //     } catch (parseError) {
  //       return helper.failed(
  //         res,
  //         "photos must be a valid array."
  //       );
  //     }

  //     if (!Array.isArray(photoUrls)) {
  //       return helper.failed(
  //         res,
  //         "photos must be an array."
  //       );
  //     }



  //     if (photoUrls.length > 10) {
  //       return helper.failed(
  //         res,
  //         "You can add a maximum of 10 photos."
  //       );
  //     }

  //     let animalIds;

  //     try {
  //       animalIds =
  //         Array.isArray(req.body.animalIds)
  //           ? req.body.animalIds
  //           : JSON.parse(req.body.animalIds);
  //     } catch (parseError) {
  //       return helper.failed(
  //         res,
  //         "animalIds must be a valid array."
  //       );
  //     }

  //     if (!Array.isArray(photoUrls)) {
  //       return helper.failed(
  //         res,
  //         "animalIds must be an array."
  //       );
  //     }


  //     // --------------------------------------------------
  //     // Create Property Transaction
  //     // --------------------------------------------------
  //     const t = await properties.sequelize.transaction();

  //     let property;

  //     try {
  //       property = await properties.create(
  //         {
  //           hostId: user.id,
  //           basicInfo: String(req.body.basicInfo).trim(),
  //           propertyTypeId: Number(req.body.propertyTypeId),
  //           description: String(req.body.description).trim(),
  //           location: String(req.body.location).trim(),
  //           latitude: Number(req.body.latitude),
  //           longitude: Number(req.body.longitude),
  //           price: Number(req.body.price),
  //           bedroom: Number(req.body.bedroom),
  //           bathroom: Number(req.body.bathroom),
  //           guest: Number(req.body.guest),
  //         },
  //         {
  //           transaction: t,
  //         }
  //       );

  //       // ------------------------------------------------
  //       // Save Amenities
  //       // ------------------------------------------------
  //       await propertiesKeyAmenities.bulkCreate(
  //         amenityIds.map((amenitiesId) => ({
  //           propertyId: property.id,
  //           amenitiesId,
  //         })),
  //         {
  //           transaction: t,
  //         }
  //       );

  //       // ------------------------------------------------
  //       // Save Photos
  //       // ------------------------------------------------
  //       await propertiesPhotos.bulkCreate(
  //         photoUrls.map((image) => ({
  //           propertyId: property.id,
  //           image,
  //         })),
  //         {
  //           transaction: t,
  //         }
  //       );

  //       // ------------------------------------------------
  //       // Save Animals
  //       // ------------------------------------------------
  //       await propertiesAnimals.bulkCreate(
  //         animalIds.map((image) => ({
  //           propertyId: property.id,
  //           animalId,
  //         })),
  //         {
  //           transaction: t,
  //         }
  //       );
  //       await t.commit();
  //     } catch (dbError) {
  //       await t.rollback();
  //       throw dbError;
  //     }


  //     // --------------------------------------------------
  //     // Get Saved Photos
  //     // --------------------------------------------------
  //     const savedPhotos = await propertiesPhotos.findAll({
  //       where: {
  //         propertyId: property.id,
  //       },
  //       attributes: ["id", "image"],
  //       order: [["id", "ASC"]],
  //     });

  //     // --------------------------------------------------
  //     // Success Response
  //     // --------------------------------------------------
  //     return helper.success(
  //       res,
  //       "Property added successfully",
  //       {
  //         ...property.toJSON(),
  //         keyAmenities: amenityIds,
  //         photos: savedPhotos,
  //       }
  //     );
  //   } catch (error) {
  //     console.log("ADD PROPERTY ERROR:", error);
  //     return helper.error(res, error);
  //   }
  // },
  addProperties: async (req, res) => {
    try {
      // 1. Normalize Property Name & Description
      req.body.basicInfo = req.body.basicInfo || req.body.propertyName || req.body.name || req.body.title || "";
      req.body.description = req.body.description || req.body.desc || req.body.details || "";

      // 2. Normalize Property Type
      req.body.propertyTypeId = req.body.propertyTypeId || req.body.categoryId || req.body.typeId || req.body.propertyType;

      // 3. Normalize Location & Coordinates
      req.body.location = req.body.location || "Abu Dhabi, UAE";
      req.body.latitude = req.body.latitude !== undefined && req.body.latitude !== "" ? Number(req.body.latitude) : 24.4539;
      req.body.longitude = req.body.longitude !== undefined && req.body.longitude !== "" ? Number(req.body.longitude) : 54.3773;

      // 4. Normalize Numbers
      const rawPrice =
        req.body.price !== undefined && req.body.price !== ""
          ? req.body.price
          : req.body.nightlyPrice !== undefined && req.body.nightlyPrice !== ""
          ? req.body.nightlyPrice
          : req.body.pricePerNight !== undefined && req.body.pricePerNight !== ""
          ? req.body.pricePerNight
          : req.body.basePrice;
      const parsedPrice = rawPrice !== undefined && rawPrice !== ""
        ? parseFloat(String(rawPrice).replace(/[^0-9.]/g, ""))
        : 0;
      req.body.price = Number.isFinite(parsedPrice) ? parsedPrice : 0;
      req.body.bedroom = req.body.bedroom !== undefined && req.body.bedroom !== "" ? Number(req.body.bedroom) : 1;
      req.body.bathroom = req.body.bathroom !== undefined && req.body.bathroom !== "" ? Number(req.body.bathroom) : 1;
      req.body.guest = req.body.guest !== undefined && req.body.guest !== "" ? Number(req.body.guest) : 2;

      const v = new Validator(req.body, {
        basicInfo: "required|minLength:2|maxLength:255",
        propertyTypeId: "required|integer",
      });

      const errors = await helper.checkValidation(v);
      if (errors) {
        return helper.failed(res, errors);
      }

      const user = req.auth;

      // --------------------------------------------------
      // Parse Amenities (Supports array, JSON string, comma string, or object array)
      // --------------------------------------------------
      let rawAmenities =
        req.body.keyAmenities !== undefined
          ? req.body.keyAmenities
          : req.body.amenityIds !== undefined
          ? req.body.amenityIds
          : req.body.amenities;
      let amenityIds = [];

      if (rawAmenities) {
        if (typeof rawAmenities === "string") {
          try {
            rawAmenities = JSON.parse(rawAmenities);
          } catch {
            rawAmenities = rawAmenities.split(",").map((s) => s.trim());
          }
        }
        if (Array.isArray(rawAmenities)) {
          amenityIds = [
            ...new Set(
              rawAmenities
                .map((item) => (typeof item === "object" && item !== null ? item.id : item))
                .map((id) => Number(id))
                .filter((id) => Number.isInteger(id) && id > 0)
            ),
          ];
        }
      }

      // --------------------------------------------------
      // Parse Photos (Supports file upload, string array, JSON array, comma string)
      // --------------------------------------------------
      let photoUrls = [];

      if (req.files) {
        const fileList = req.files.photos || req.files.images || req.files.file;
        if (fileList) {
          const filesToUpload = Array.isArray(fileList) ? fileList : [fileList];
          for (const f of filesToUpload) {
            const uploadedPath = await helper.fileUpload(f, "properties");
            if (uploadedPath) photoUrls.push(uploadedPath);
          }
        }
      }

      let rawPhotos = req.body.photos !== undefined ? req.body.photos : req.body.images;
      if (rawPhotos) {
        if (typeof rawPhotos === "string") {
          try {
            rawPhotos = JSON.parse(rawPhotos);
          } catch {
            rawPhotos = rawPhotos.split(",").map((s) => s.trim());
          }
        }
        if (Array.isArray(rawPhotos)) {
          rawPhotos.forEach((p) => {
            const url = typeof p === "object" && p !== null ? (p.image || p.url) : String(p).trim();
            if (url) photoUrls.push(url);
          });
        }
      }

      photoUrls = [...new Set(photoUrls.filter(Boolean))];

      // Clean default property photo if none provided
      if (photoUrls.length === 0) {
        photoUrls = [
          "https://images.unsplash.com/photo-1512917774080-9991f1c4c750?q=80&w=2070&auto=format&fit=crop",
        ];
      }

      // --------------------------------------------------
      // Parse Animals (Supports array, JSON string, comma string, or object array)
      // --------------------------------------------------
      let rawAnimals =
        req.body.animalIds !== undefined
          ? req.body.animalIds
          : req.body.animals !== undefined
          ? req.body.animals
          : req.body.friendlyAnimals;
      let animalIds = [];

      if (rawAnimals) {
        if (typeof rawAnimals === "string") {
          try {
            rawAnimals = JSON.parse(rawAnimals);
          } catch {
            rawAnimals = rawAnimals.split(",").map((s) => s.trim());
          }
        }
        if (Array.isArray(rawAnimals)) {
          animalIds = [
            ...new Set(
              rawAnimals
                .map((item) => (typeof item === "object" && item !== null ? item.id : item))
                .map((id) => Number(id))
                .filter((id) => Number.isInteger(id) && id > 0)
            ),
          ];
        }
      }

      // Filter to existing DB catalog IDs to avoid FK constraint failures
      amenityIds = await filterValidIds(amenities, amenityIds);
      animalIds = await filterValidIds(friendlyAnimals, animalIds);

      // --------------------------------------------------
      // Check Property Type
      // --------------------------------------------------
      const type = await propertyTypes.findOne({
        where: {
          id: Number(req.body.propertyTypeId),
        },
      });

      if (!type) {
        return helper.failed(
          res,
          "Property type not found or not available."
        );
      }

      // --------------------------------------------------
      // Create Property Transaction
      // --------------------------------------------------
      const t = await properties.sequelize.transaction();

      let property;
      const resolvedHostId =
        user && user.role !== "Admin"
          ? user.id
          : req.body.hostId
          ? Number(req.body.hostId)
          : user
          ? user.id
          : 1;

      try {
        const draftRequested = String(req.body.status || '').toLowerCase() === 'draft' ||
          String(req.body.status || '').toLowerCase() === 'inactive';
        const resolvedStatus = draftRequested ? 'Inactive' : 'Active';
        const resolvedReviewStatus =
          req.body.reviewStatus || (draftRequested ? 'Draft' : 'In_Review');

        property = await properties.create(
          {
            hostId: resolvedHostId,
            basicInfo: String(req.body.basicInfo).trim(),
            propertyTypeId: Number(req.body.propertyTypeId),
            description: String(req.body.description).trim(),
            location: String(req.body.location).trim(),
            latitude: Number(req.body.latitude),
            longitude: Number(req.body.longitude),
            price: Number(req.body.price),
            bedroom: Number(req.body.bedroom),
            bathroom: Number(req.body.bathroom),
            guest: Number(req.body.guest),
            status: resolvedStatus,
            reviewStatus: resolvedReviewStatus,
            houseRules: req.body.houseRules
              ? typeof req.body.houseRules === 'string'
                ? req.body.houseRules
                : JSON.stringify(req.body.houseRules)
              : null,
            bookingSettings: req.body.bookingSettings
              ? typeof req.body.bookingSettings === 'string'
                ? req.body.bookingSettings
                : JSON.stringify(req.body.bookingSettings)
              : null,
            checkInInstructions: req.body.checkInInstructions
              ? typeof req.body.checkInInstructions === 'string'
                ? req.body.checkInInstructions
                : JSON.stringify(req.body.checkInInstructions)
              : null,
          },
          {
            transaction: t,
          }
        );

        // ------------------------------------------------
        // Save Amenities
        // ------------------------------------------------
        if (amenityIds.length > 0) {
          await propertiesKeyAmenities.bulkCreate(
            amenityIds.map((amenitiesId) => ({
              propertyId: property.id,
              amenitiesId: amenitiesId,
            })),
            {
              transaction: t,
            }
          );
        }

        // ------------------------------------------------
        // Save Photos
        // ------------------------------------------------
        await propertiesPhotos.bulkCreate(
          photoUrls.map((image) => ({
            propertyId: property.id,
            image: image,
          })),
          {
            transaction: t,
          }
        );

        // ------------------------------------------------
        // Save Animals
        // ------------------------------------------------
        if (animalIds.length > 0) {
          await propertiesAnimals.bulkCreate(
            animalIds.map((animalId) => ({
              propertyId: property.id,
              animalId: animalId,
            })),
            {
              transaction: t,
            }
          );
        }

        await t.commit();

      } catch (dbError) {
        await t.rollback();
        throw dbError;
      }

      // --------------------------------------------------
      // Get Saved Photos
      // --------------------------------------------------
      const savedPhotos = await propertiesPhotos.findAll({
        where: {
          propertyId: property.id,
        },
        attributes: ["id", "image"],
        order: [["id", "ASC"]],
      });

      // --------------------------------------------------
      // Get Saved Photos
      // --------------------------------------------------
      const savedamenity = await propertiesKeyAmenities.findAll({
        where: {
          propertyId: property.id,
        },
        attributes: ["id", "propertyId", "amenitiesId"],
        order: [["id", "ASC"]],
      });


      // --------------------------------------------------
      // Get Saved Animals
      // --------------------------------------------------
      const savedAnimals = await propertiesAnimals.findAll({
        where: {
          propertyId: property.id,
        },
        attributes: ["id", "animalId"],
        order: [["id", "ASC"]],
      });

      // --------------------------------------------------
      // Success Response
      // --------------------------------------------------
      return helper.success(
        res,
        "Property added successfully",
        {
          ...property.toJSON(),
          amenities: savedamenity,
          photos: savedPhotos,
          animals: savedAnimals,
        }
      );

    } catch (error) {
      console.log("ADD PROPERTY ERROR:", error);

      return helper.error(res, error);
    }
  },

  getProperties: async (req, res) => {
    try {
      // Pagination
      const page = Math.max(parseInt(req.query.page) || 1, 1);
      const limit = Math.max(parseInt(req.query.limit) || 10, 1);

      const offset = (page - 1) * limit;

      // Search and Filter conditions
      let whereClause = { deletedAt: null };

      // 1. Host listings filter
      if (req.query.isMyListing == 1 || req.query.myProperties == 1) {
        if (req.auth && req.auth.id) {
          whereClause.hostId = req.auth.id;
        }
      } else if (req.query.hostId) {
        whereClause.hostId = req.query.hostId;
      }

      // 2. Keyword Search
      const search = req.query.search || req.query.searchKey || req.query.q || req.query.keyword;
      if (search && search.trim()) {
        whereClause[Op.or] = [
          { basicInfo: { [Op.like]: `%${search.trim()}%` } },
          { location: { [Op.like]: `%${search.trim()}%` } },
          { description: { [Op.like]: `%${search.trim()}%` } },
        ];
      }

      // 3. Location / City
      const city = req.query.city || req.query.destination || req.query.location;
      if (city && city.trim() && !search) {
        whereClause.location = { [Op.like]: `%${city.trim()}%` };
      }

      // 4. Property Type
      const propertyTypeId = req.query.propertyTypeId || req.query.categoryId || req.query.typeId;
      if (propertyTypeId) {
        whereClause.propertyTypeId = Number(propertyTypeId);
      }

      // 5. Price Range
      if (req.query.minPrice !== undefined && req.query.maxPrice !== undefined) {
        whereClause.price = {
          [Op.between]: [Number(req.query.minPrice), Number(req.query.maxPrice)],
        };
      } else if (req.query.minPrice !== undefined) {
        whereClause.price = { [Op.gte]: Number(req.query.minPrice) };
      } else if (req.query.maxPrice !== undefined) {
        whereClause.price = { [Op.lte]: Number(req.query.maxPrice) };
      }

      // 6. Guest capacity, Bedrooms, Bathrooms
      if (req.query.guest || req.query.guests) {
        whereClause.guest = { [Op.gte]: Number(req.query.guest || req.query.guests) };
      }
      if (req.query.bedroom || req.query.bedrooms) {
        whereClause.bedroom = { [Op.gte]: Number(req.query.bedroom || req.query.bedrooms) };
      }
      if (req.query.bathroom || req.query.bathrooms) {
        whereClause.bathroom = { [Op.gte]: Number(req.query.bathroom || req.query.bathrooms) };
      }

      const { count, rows: propertiesList } =
        await properties.findAndCountAll({
          where: whereClause,

          attributes: {
            include: [
              [
                db.sequelize.literal(`(
                SELECT IFNULL(ROUND(AVG(rating), 1), 0)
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
            ],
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
              model: users,
              as: "host",
              attributes: [
                "id",
                "name",
                "image",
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
                    "type",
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

          limit: limit,
          offset: offset,
          distinct: true,
        });

      // Pagination calculation
      const totalRecords = count;
      const totalPages = Math.ceil(totalRecords / limit);

      const formattedProperties = propertiesList.map((p) => formatPropertyAssetUrls(req, p));

      return helper.success(
        res,
        "Properties fetched successfully",
        {
          properties: formattedProperties,

          pagination: {
            currentPage: page,
            limit: limit,
            totalRecords: totalRecords,
            totalPages: totalPages,

          },
        }
      );

    } catch (error) {
      console.log("GET PROPERTIES ERROR:", error);

      return helper.error(res, error);
    }
  },
  propertyDetail: async (req, res) => {
    try {
      const propertyId =
        req.params.propertyId ||
        req.params.propertyTypeId ||
        req.params.id;

      if (!propertyId || isNaN(propertyId)) {
        return helper.failed(
          res,
          "Property id is required and must be an integer."
        );
      }

      const propertyDetail = await properties.findOne({
        where: {
          id: Number(propertyId),
          deletedAt: null,
        },


        attributes: {
          include: [
            [
              db.sequelize.literal(`(
        SELECT IFNULL(ROUND(AVG(r.rating), 1), 0)
        FROM reviews r
        WHERE r.propertyId = properties.id
      )`),
              "avgRating",
            ],
            [
              db.sequelize.literal(`(
        SELECT IFNULL(ROUND(AVG(r.cleanness), 1), 0)
        FROM reviews r
        WHERE r.propertyId = properties.id
      )`),
              "cleannessRating",
            ],
            [
              db.sequelize.literal(`(
        SELECT IFNULL(ROUND(AVG(r.accuracy), 1), 0)
        FROM reviews r
        WHERE r.propertyId = properties.id
      )`),
              "accuracyRating",
            ],
            [
              db.sequelize.literal(`(
        SELECT IFNULL(ROUND(AVG(r.checkIn), 1), 0)
        FROM reviews r
        WHERE r.propertyId = properties.id
      )`),
              "checkInRating",
            ],
            [
              db.sequelize.literal(`(
        SELECT IFNULL(ROUND(AVG(r.communication), 1), 0)
        FROM reviews r
        WHERE r.propertyId = properties.id
      )`),
              "communicationRating",
            ],
            [
              db.sequelize.literal(`(
        SELECT IFNULL(ROUND(AVG(r.location), 1), 0)
        FROM reviews r
        WHERE r.propertyId = properties.id
      )`),
              "locationRating",
            ],
            [
              db.sequelize.literal(`(
        SELECT IFNULL(ROUND(AVG(r.value), 1), 0)
        FROM reviews r
        WHERE r.propertyId = properties.id
      )`),
              "valueRating",
            ],
            [
              db.sequelize.literal(`(
        SELECT COUNT(*)
        FROM reviews r
        WHERE r.propertyId = properties.id
      )`),
              "ratingCount",
            ],
          ],
        },


        include: [
          // Property Type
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

          // Host
          {
            model: users,
            as: "host",
            attributes: [
              "id",
              "name",
              "image",
            ],
            required: false,
          },

          // Property Photos
          {
            model: propertiesPhotos,
            as: "propertiesPhotos",
            attributes: [
              "id",
              "image",
            ],
            required: false,
          },

          // Amenities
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
                  "type",
                  "status",
                ],
                required: false,
              },
            ],
          },

          // Friendly Animals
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

          // Property Reviews
          {
            model: reviews,
            as: "reviews",
            where: { reviewType: "guest_to_property" },
            required: false,
            separate: true,
            limit: 5,
            order: [["id", "DESC"]],
            include: [
              {
                model: users,
                as: 'user',
                attributes: ['id', 'name', 'image']
              }
            ]
          },
        ],
      });

      // Property not found
      if (!propertyDetail) {
        return helper.failed(res, "Property not found");
      }

      return helper.success(
        res,
        "Property detail fetched successfully",
        formatPropertyAssetUrls(req, propertyDetail)
      );

    } catch (error) {
      console.log("PROPERTY DETAIL ERROR:", error);

      return helper.error(res, error);
    }
  },

  getPropertyReviews: async (req, res) => {
    try {
      const { propertyId } = req.params;

      // Validate params
      const v = new Validator(req.params, {
        propertyId: "required|integer",
      });

      const errors = await helper.checkValidation(v);

      if (errors) {
        return helper.failed(res, errors);
      }

      // Pagination
      const page = Math.max(parseInt(req.query.page) || 1, 1);
      const limit = Math.max(parseInt(req.query.limit) || 10, 1);

      const offset = (page - 1) * limit;

      // Check property exists
      const property = await properties.findOne({
        where: {
          id: propertyId,
          // deletedAt: null,
        },
        attributes: ["id"],
      });

      if (!property) {
        return helper.failed(res, "Property not found");
      }

      // Get reviews
      const { count, rows: reviewsList } =
        await reviews.findAndCountAll({
          where: {
            propertyId: propertyId,
            reviewType: "guest_to_property",
          },

          attributes: [
            "id",
            "propertyId",
            "bookingId",
            "rating",
            "cleanness",
            "accuracy",
            "checkIn",
            "communication",
            "location",
            "value",
            "review",
            "photos",
            "hostReply",
            "hostRepliedAt",
            "createdAt",
          ],

          include: [
            {
              model: users,
              as: "user",
              attributes: [
                "id",
                "name",
                "image",
              ],
              required: false,
            },
          ],

          order: [
            ["id", "DESC"],
          ],

          limit: limit,
          offset: offset,

          distinct: true,
        });

      const formattedReviews = reviewsList.map((r) => {
        const j = r.toJSON();
        return {
          ...j,
          photos: formatReviewPhotos(req, j.photos),
          user: j.user ? { ...j.user, image: helper.toImageUrl(req, j.user.image) } : j.user,
        };
      });

      const totalRecords = count;
      const totalPages = Math.ceil(totalRecords / limit);

      return helper.success(
        res,
        "Property reviews fetched successfully",
        {
          reviews: formattedReviews,

          pagination: {
            currentPage: page,
            limit: limit,
            totalRecords: totalRecords,
            totalPages: totalPages,
          },
        }
      );

    } catch (error) {
      console.log("GET PROPERTY REVIEWS ERROR:", error);

      return helper.error(res, error);
    }
  },
  deleteProperty: async (req, res) => {
    try {
      const { propertyId } = req.params;

      const v = new Validator(req.params, {
        propertyId: "required|integer",
      });

      const errors = await helper.checkValidation(v);

      if (errors) {
        return helper.failed(res, errors);
      }

      // Check property exists
      const property = await properties.findOne({
        where: {
          id: propertyId,
          deletedAt: null,
        },
      });

      if (!property) {
        return helper.failed(res, "Property not found");
      }

      // Soft delete property
      await properties.update(
        {
          deletedAt: new Date(),
        },
        {
          where: {
            id: propertyId,
            deletedAt: null,
          },
        }
      );

      return helper.success(
        res,
        "Property deleted successfully",
        {}
      );

    } catch (error) {
      console.log("DELETE PROPERTY ERROR:", error);

      return helper.error(res, error);
    }
  },

  editProperties: async (req, res) => {
    try {
      console.log("EDIT PROPERTY REQUEST:", req.body);

      // Support propertyId from params if not in body
      if (!req.body.propertyId) {
        const idFromParam =
          req.params.propertyTypeId ||
          req.params.propertyId ||
          req.params.id;
        if (idFromParam) {
          req.body.propertyId = Number(idFromParam);
        }
      }

      const v = new Validator(req.body, {
        propertyId: "required|integer",
      });

      const errors = await helper.checkValidation(v);

      if (errors) {
        return helper.failed(res, errors);
      }

      const { propertyId } = req.body;

      // Helper: string JSON array -> actual array
      const parseArray = (value, fieldName) => {
        if (value === undefined || value === null || value === "") {
          return null;
        }

        // Already array
        if (Array.isArray(value)) {
          return value;
        }

        // JSON string
        if (typeof value === "string") {
          try {
            const parsed = JSON.parse(value);

            if (!Array.isArray(parsed)) {
              throw new Error(`${fieldName} must be an array`);
            }

            return parsed;
          } catch (error) {
            throw new Error(
              `${fieldName} must be a valid JSON array`
            );
          }
        }

        throw new Error(`${fieldName} must be an array`);
      };

      // Parse array fields
      const rawAmenities =
        req.body.keyAmenities !== undefined
          ? req.body.keyAmenities
          : req.body.amenityIds !== undefined
          ? req.body.amenityIds
          : req.body.amenities;
      const keyAmenities = parseArray(
        rawAmenities,
        "keyAmenities"
      );

      const photos = parseArray(
        req.body.photos !== undefined ? req.body.photos : req.body.images,
        "photos"
      );

      const rawAnimals =
        req.body.animalIds !== undefined
          ? req.body.animalIds
          : req.body.animals !== undefined
          ? req.body.animals
          : req.body.friendlyAnimals;
      const animalIds = parseArray(
        rawAnimals,
        "animalIds"
      );

      // Find property
      const property = await properties.findOne({
        where: {
          id: propertyId,
          deletedAt: null,
        },
      });

      if (!property) {
        return helper.failed(res, "Property not found");
      }

      // Transaction
      const t = await properties.sequelize.transaction();

      try {
        // Build update payload
        const updatePayload = {
          basicInfo: req.body.basicInfo || req.body.propertyName || req.body.name,
          propertyTypeId: req.body.propertyTypeId,
          description: req.body.description,
          location: req.body.location,
          latitude: req.body.latitude,
          longitude: req.body.longitude,
          price:
            req.body.price !== undefined
              ? req.body.price
              : req.body.nightlyPrice !== undefined
              ? req.body.nightlyPrice
              : req.body.pricePerNight,
          bedroom: req.body.bedroom,
          bathroom: req.body.bathroom,
          guest: req.body.guest,
        };

        if (req.body.status !== undefined) {
          const s = String(req.body.status).toLowerCase();
          updatePayload.status = (s === 'live' || s === 'active') ? 'Active' : 'Inactive';
        }

        if (req.body.permitStatus !== undefined) {
          updatePayload.permitStatus = req.body.permitStatus;
        }

        // Update property
        await property.update(
          updatePayload,
          {
            transaction: t,
          }
        );

        // ============================
        // KEY AMENITIES
        // ============================

        if (keyAmenities !== null) {
          await propertiesKeyAmenities.destroy({
            where: {
              propertyId: propertyId,
            },
            transaction: t,
          });

          const validAmenityIds = await filterValidIds(
            amenities,
            keyAmenities
              .map((item) => (typeof item === "object" && item !== null ? item.id : item))
              .map((id) => Number(id))
              .filter((id) => Number.isInteger(id) && id > 0)
          );

          if (validAmenityIds.length > 0) {
            await propertiesKeyAmenities.bulkCreate(
              validAmenityIds.map((amenitiesId) => ({
                propertyId: propertyId,
                amenitiesId: Number(amenitiesId),
              })),
              {
                transaction: t,
              }
            );
          }
        }

        // ============================
        // PHOTOS
        // ============================

        if (photos !== null) {
          await propertiesPhotos.destroy({
            where: {
              propertyId: propertyId,
            },
            transaction: t,
          });

          if (photos.length > 0) {
            await propertiesPhotos.bulkCreate(
              photos.map((image) => ({
                propertyId: propertyId,
                image: image,
              })),
              {
                transaction: t,
              }
            );
          }
        }

        // ============================
        // ANIMALS
        // ============================

        if (animalIds !== null) {
          await propertiesAnimals.destroy({
            where: {
              propertyId: propertyId,
            },
            transaction: t,
          });

          const validAnimalIds = await filterValidIds(
            friendlyAnimals,
            [
              ...new Set(
                animalIds
                  .map((item) => (typeof item === "object" && item !== null ? item.id : item))
                  .map((id) => Number(id))
                  .filter((id) => Number.isInteger(id) && id > 0)
              ),
            ]
          );

          if (validAnimalIds.length > 0) {
            await propertiesAnimals.bulkCreate(
              validAnimalIds.map((animalId) => ({
                propertyId: propertyId,
                animalId: animalId,
              })),
              {
                transaction: t,
              }
            );
          }
        }

        await t.commit();

      } catch (dbError) {
        await t.rollback();
        throw dbError;
      }

      // ============================
      // GET UPDATED DATA
      // ============================

      const updated = await properties.findOne({
        where: {
          id: propertyId,
        },
      });

      const savedPhotos = await propertiesPhotos.findAll({
        where: {
          propertyId: propertyId,
        },
        attributes: [
          "id",
          "image",
        ],
        order: [
          ["id", "ASC"],
        ],
      });

      const savedAmenities = await propertiesKeyAmenities.findAll({
        where: {
          propertyId: propertyId,
        },
        attributes: [
          "id",
          "amenitiesId",
        ],
        order: [
          ["id", "ASC"],
        ],
      });

      const savedAnimals = await propertiesAnimals.findAll({
        where: {
          propertyId: propertyId,
        },
        attributes: [
          "id",
          "animalId",
        ],
        order: [
          ["id", "ASC"],
        ],
      });

      return helper.success(
        res,
        "Property updated successfully",
        {
          ...updated.toJSON(),

          keyAmenities: savedAmenities.map(
            (item) => item.amenitiesId
          ),

          photos: savedPhotos,

          animalIds: savedAnimals.map(
            (item) => item.animalId
          ),
        }
      );

    } catch (error) {
      console.log(
        "EDIT PROPERTY ERROR:",
        error
      );

      return helper.error(res, error);
    }
  },

  /**
   * Publish or Unpublish a Host Listing
   */
  updatePropertyStatus: async (req, res) => {
    try {
      const userId = req.auth.id;
      const propertyId = Number(req.params.propertyId || req.body.propertyId);
      const rawStatus = req.body.status || req.body.action;

      if (!propertyId) return helper.failed(res, "propertyId is required");
      if (!rawStatus) return helper.failed(res, "status is required (Active/Inactive or publish/unpublish)");

      const property = await properties.findOne({
        where: { id: propertyId, deletedAt: null },
      });
      if (!property) return helper.failed(res, "Property not found");
      if (req.auth.role !== "Admin" && Number(property.hostId) !== Number(userId)) {
        return helper.forbidden(res, "Access denied to this property");
      }

      const norm = String(rawStatus).trim().toLowerCase();
      let newStatus;
      if (["active", "live", "publish", "published", "1", "true"].includes(norm)) {
        newStatus = "Active";
      } else if (["inactive", "unpublish", "unpublished", "paused", "0", "false"].includes(norm)) {
        newStatus = "Inactive";
      } else {
        return helper.failed(res, "Invalid status. Allowed: Active, Inactive, publish, unpublish");
      }

      await property.update({ status: newStatus });

      return helper.success(
        res,
        newStatus === "Active" ? "Listing published successfully" : "Listing unpublished successfully",
        {
          id: property.id,
          status: property.status,
          reviewStatus: property.reviewStatus || "In_Review",
          rejectionReason: property.rejectionReason || null,
        }
      );
    } catch (error) {
      console.log("UPDATE PROPERTY STATUS ERROR:", error);
      return helper.error(res, error);
    }
  },

  /**
   * Update House Rules, Booking Settings, and Check-in Instructions for a Listing
   */
  updatePropertySettings: async (req, res) => {
    try {
      const userId = req.auth.id;
      const propertyId = Number(req.params.propertyId || req.body.propertyId);
      if (!propertyId) return helper.failed(res, "propertyId is required");

      const property = await properties.findOne({
        where: { id: propertyId, deletedAt: null },
      });
      if (!property) return helper.failed(res, "Property not found");
      if (req.auth.role !== "Admin" && Number(property.hostId) !== Number(userId)) {
        return helper.forbidden(res, "Access denied to this property");
      }

      const updateData = {};

      if (req.body.houseRules !== undefined) {
        const existingRules = parseJsonSafe(property.houseRules, {});
        const incomingRules =
          typeof req.body.houseRules === "string"
            ? parseJsonSafe(req.body.houseRules, { text: req.body.houseRules })
            : req.body.houseRules;
        updateData.houseRules = JSON.stringify({ ...existingRules, ...incomingRules });
      }

      if (req.body.bookingSettings !== undefined) {
        const existingSettings = parseJsonSafe(property.bookingSettings, {});
        const incomingSettings =
          typeof req.body.bookingSettings === "string"
            ? parseJsonSafe(req.body.bookingSettings, {})
            : req.body.bookingSettings;
        updateData.bookingSettings = JSON.stringify({ ...existingSettings, ...incomingSettings });
      }

      if (
        req.body.checkInInstructions !== undefined ||
        req.body.arrivalInstructions !== undefined ||
        req.body.doorCode !== undefined ||
        req.body.wifiName !== undefined ||
        req.body.wifiPassword !== undefined ||
        req.body.parkingInfo !== undefined ||
        req.body.houseManual !== undefined
      ) {
        const existingGuide = parseJsonSafe(property.checkInInstructions, {});
        const incomingGuide = req.body.checkInInstructions
          ? typeof req.body.checkInInstructions === "string"
            ? parseJsonSafe(req.body.checkInInstructions, { arrivalInstructions: req.body.checkInInstructions })
            : req.body.checkInInstructions
          : {};
        const directFields = {};
        for (const k of [
          "arrivalInstructions",
          "doorCode",
          "wifiName",
          "wifiPassword",
          "parkingInfo",
          "houseManual",
          "checkInTime",
          "checkOutTime",
        ]) {
          if (req.body[k] !== undefined) directFields[k] = req.body[k];
        }
        updateData.checkInInstructions = JSON.stringify({
          ...existingGuide,
          ...incomingGuide,
          ...directFields,
        });
      }

      if (Object.keys(updateData).length === 0) {
        return helper.failed(res, "No settings fields provided to update");
      }

      await property.update(updateData);

      return helper.success(res, "Property settings updated successfully", {
        id: property.id,
        status: property.status,
        reviewStatus: property.reviewStatus || "In_Review",
        rejectionReason: property.rejectionReason || null,
        houseRules: parseJsonSafe(property.houseRules, {}),
        bookingSettings: parseJsonSafe(property.bookingSettings, {}),
        checkInInstructions: parseJsonSafe(property.checkInInstructions, {}),
      });
    } catch (error) {
      console.log("UPDATE PROPERTY SETTINGS ERROR:", error);
      return helper.error(res, error);
    }
  },
};
