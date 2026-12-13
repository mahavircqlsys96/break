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
  chatRoom,
  messages,
  cms,
  notifications,
  contactUs,
  reviews,
  reportUser,
  propertiesAnimals,
  faqs,
  wishlistFolders,
  blockedUsers,
} = db;

module.exports = {
  /**
   * Home Screen Data (Break Mobile App)
   * Returns categories, popular destinations, featured properties, and recent listings.
   */
  home: async (req, res) => {
    try {
      const currentUserId = req.auth ? req.auth.id : 0;

      // 1. Property Categories (Farms, Vacation homes, Resorts, Desert camps)
      const categories = await propertyTypes.findAll({
        where: { status: 'Active' },
        attributes: ['id', 'title', 'icon'],
        order: [['id', 'ASC']],
      });

      // 2. Popular Destinations in UAE
      const destinations = [
        {
          id: 'auh',
          name: 'Abu Dhabi',
          area: 'Al Wathba, Yas Island & Saadiyat',
          image: 'https://images.unsplash.com/photo-1512453979798-5ea266f8880c?w=600&auto=format&fit=crop&q=80',
        },
        {
          id: 'dxb',
          name: 'Dubai',
          area: 'Palm Jumeirah, Downtown & Desert',
          image: 'https://images.unsplash.com/photo-1580674684081-7617fbf3d745?w=600&auto=format&fit=crop&q=80',
        },
        {
          id: 'aln',
          name: 'Al Ain',
          area: 'Jebel Hafeet & Oasis Farms',
          image: 'https://images.unsplash.com/photo-1544644181-1484b3fdfc62?w=600&auto=format&fit=crop&q=80',
        },
        {
          id: 'rak',
          name: 'Ras Al Khaimah',
          area: 'Jebel Jais & Al Wadi Desert',
          image: 'https://images.unsplash.com/photo-1509316975850-ff9c5deb0cd9?w=600&auto=format&fit=crop&q=80',
        },
        {
          id: 'shj',
          name: 'Sharjah',
          area: 'Mleiha Desert & Heritage Area',
          image: 'https://images.unsplash.com/photo-1518684079-3c830dcef090?w=600&auto=format&fit=crop&q=80',
        },
      ];

      // 3. Featured Properties
      const featuredProperties = await properties.findAll({
        where: { deletedAt: null },
        attributes: {
          include: [
            [
              db.sequelize.literal(`(
                SELECT IFNULL(ROUND(AVG(rating), 1), 0)
                FROM reviews
                WHERE reviews.propertyId = properties.id
              )`),
              'avgRating',
            ],
            [
              db.sequelize.literal(`(
                SELECT COUNT(*)
                FROM reviews
                WHERE reviews.propertyId = properties.id
              )`),
              'ratingCount',
            ],
            [
              db.sequelize.literal(`(
                SELECT COUNT(*)
                FROM wishlists
                WHERE wishlists.propertyId = properties.id
                AND wishlists.userId = ${currentUserId}
              )`),
              'isWishlisted',
            ],
          ],
        },
        include: [
          {
            model: propertyTypes,
            as: 'propertyType',
            attributes: ['id', 'title', 'icon'],
            required: false,
          },
          {
            model: users,
            as: 'host',
            attributes: ['id', 'name', 'image'],
            required: false,
          },
          {
            model: propertiesPhotos,
            as: 'propertiesPhotos',
            attributes: ['id', 'image'],
            required: false,
          },
        ],
        order: [['id', 'DESC']],
        limit: 10,
      });

      // Format properties & categories for client
      const formattedCategories = categories.map((c) => {
        const item = c.toJSON();
        return {
          ...item,
          icon: helper.toImageUrl(req, item.icon),
        };
      });

      const formattedProperties = featuredProperties.map((p) => {
        const item = p.toJSON();
        if (item.propertyType && item.propertyType.icon) {
          item.propertyType.icon = helper.toImageUrl(req, item.propertyType.icon);
        }
        if (Array.isArray(item.propertiesPhotos)) {
          item.propertiesPhotos = item.propertiesPhotos.map((ph) => ({
            ...ph,
            image: helper.toImageUrl(req, ph.image),
          }));
        }
        return {
          ...item,
          name: item.basicInfo || '—',
          avgRating: Number(item.avgRating) || 0,
          ratingCount: Number(item.ratingCount) || 0,
          isWishlisted: Number(item.isWishlisted) > 0,
        };
      });

      return helper.success(res, 'Home data fetched successfully', {
        banners: [
          {
            id: 1,
            title: 'Discover Luxury Farms & Desert Retreats',
            subtitle: 'Book unique farm stays, chalets, and private desert lodges across the UAE.',
            code: 'BREAK2026',
            discount: '15% OFF',
          },
        ],
        categories: formattedCategories,
        destinations,
        featuredProperties: formattedProperties,
      });
    } catch (error) {
      console.log('HOME ERROR:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Toggle Wishlist (Heart button)
   * Adds property if not present, removes if already wishlisted.
   */
  toggleWishlist: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        propertyId: 'required|integer',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const userId = req.auth.id;
      const propertyId = Number(req.body.propertyId);
      const folderId = req.body.folderId ? Number(req.body.folderId) : null;
      let folderName = req.body.wishlistName || null;

      if (folderId) {
        const folder = await wishlistFolders.findOne({ where: { id: folderId, userId } });
        if (!folder) return helper.failed(res, 'Wishlist folder not found');
        if (!folderName) folderName = folder.name;
      }

      const property = await properties.findOne({
        where: { id: propertyId, deletedAt: null },
      });
      if (!property) return helper.failed(res, 'Property not found');

      const existing = await wishlists.findOne({
        where: { userId, propertyId },
      });

      if (existing) {
        await existing.destroy();
        return helper.success(res, 'Removed from wishlist', {
          wishlistId: existing.id,
          propertyId,
          isWishlisted: false,
        });
      } else {
        const created = await wishlists.create({
          userId,
          propertyId,
          folderId,
          wishlistName: folderName || property.basicInfo || 'Favorites',
          notes: req.body.notes || null,
        });
        return helper.success(res, 'Added to wishlist', {
          wishlistId: created.id,
          folderId: created.folderId,
          propertyId,
          isWishlisted: true,
        });
      }
    } catch (error) {
      console.log('toggleWishlist error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Add to Wishlist
   */
  addWishlist: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        propertyId: 'required|integer',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const userId = req.auth.id;
      const propertyId = Number(req.body.propertyId);
      const folderId = req.body.folderId ? Number(req.body.folderId) : null;
      let { wishlistName = 'My Wishlist', notes = '' } = req.body;

      if (folderId) {
        const folder = await wishlistFolders.findOne({ where: { id: folderId, userId } });
        if (!folder) return helper.failed(res, 'Wishlist folder not found');
        wishlistName = req.body.wishlistName || folder.name;
      }

      const property = await properties.findOne({
        where: { id: propertyId, deletedAt: null },
      });
      if (!property) return helper.failed(res, 'Property not found');

      const alreadyWishlist = await wishlists.findOne({
        where: { userId, propertyId },
      });
      if (alreadyWishlist) {
        return helper.failed(res, 'Property is already in wishlist');
      }

      const wishlist = await wishlists.create({
        userId,
        propertyId,
        folderId,
        wishlistName,
        notes,
      });

      return helper.success(res, 'Property added to wishlist successfully', {
        ...wishlist.toJSON(),
        wishlistId: wishlist.id,
        isWishlisted: true,
      });
    } catch (error) {
      console.log('addWishlist error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Get User Wishlist
   */
  getWishlist: async (req, res) => {
    try {
      const userId = req.auth.id;
      const page = parseInt(req.query.page) || 1;
      const limit = parseInt(req.query.limit) || 20;
      const offset = (page - 1) * limit;
      const whereClause = { userId };
      if (req.query.folderId) {
        whereClause.folderId = Number(req.query.folderId);
      }

      const { count, rows } = await wishlists.findAndCountAll({
        where: whereClause,
        include: [
          {
            model: properties,
            as: 'property',
            required: true,
            attributes: {
              include: [
                [
                  db.sequelize.literal(`(
                    SELECT IFNULL(ROUND(AVG(rating), 1), 0)
                    FROM reviews
                    WHERE reviews.propertyId = property.id
                  )`),
                  'avgRating',
                ],
                [
                  db.sequelize.literal(`(
                    SELECT COUNT(*)
                    FROM reviews
                    WHERE reviews.propertyId = property.id
                  )`),
                  'ratingCount',
                ],
              ],
            },
            include: [
              {
                model: propertyTypes,
                as: 'propertyType',
                attributes: ['id', 'title', 'icon'],
                required: false,
              },
              {
                model: propertiesPhotos,
                as: 'propertiesPhotos',
                attributes: ['id', 'image'],
                required: false,
              },
              {
                model: users,
                as: 'host',
                attributes: ['id', 'name', 'image'],
                required: false,
              },
            ],
          },
        ],
        order: [['createdAt', 'DESC']],
        limit,
        offset,
      });

      const formatted = rows.map((w) => {
        const item = w.toJSON();
        const p = item.property || {};
        return {
          wishlistId: item.id,
          folderId: item.folderId || null,
          wishlistName: item.wishlistName,
          notes: item.notes,
          propertyId: p.id,
          name: p.basicInfo,
          basicInfo: p.basicInfo,
          location: p.location,
          price: p.price,
          avgRating: Number(p.avgRating) || 0,
          ratingCount: Number(p.ratingCount) || 0,
          photos: (p.propertiesPhotos || []).map((ph) => ({
            ...ph,
            image: helper.toImageUrl(req, ph.image),
          })),
          propertyType: p.propertyType,
          host: p.host,
          isWishlisted: true,
        };
      });

      const totalPages = Math.ceil(count / limit);

      return helper.success(res, 'Wishlist fetched successfully', {
        list: formatted,
        pagination: {
          total: count,
          page,
          limit,
          totalPages,
          hasNextPage: page < totalPages,
        },
      });
    } catch (error) {
      console.log('getWishlist error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Remove from Wishlist
   */
  removeWishlist: async (req, res) => {
    try {
      const userId = req.auth.id;
      const wishlistId = req.body.wishlistId || req.params.wishlistId;
      const propertyId = req.body.propertyId || req.params.propertyId;

      let whereClause = { userId };
      if (wishlistId) {
        whereClause.id = wishlistId;
      } else if (propertyId) {
        whereClause.propertyId = propertyId;
      } else {
        return helper.failed(res, 'wishlistId or propertyId is required');
      }

      const deleted = await wishlists.destroy({ where: whereClause });
      if (!deleted) {
        return helper.failed(res, 'Wishlist item not found');
      }

      return helper.success(res, 'Removed from wishlist successfully', {
        isWishlisted: false,
      });
    } catch (error) {
      console.log('removeWishlist error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Wishlist Folder CRUD & Item Move
   */
  getWishlistFolders: async (req, res) => {
    try {
      const userId = req.auth.id;
      const folders = await wishlistFolders.findAll({
        where: { userId },
        include: [
          {
            model: wishlists,
            as: 'items',
            required: false,
            include: [
              {
                model: properties,
                as: 'property',
                attributes: ['id', 'basicInfo', 'price'],
                required: false,
                include: [
                  { model: propertiesPhotos, as: 'propertiesPhotos', attributes: ['image'], limit: 1 },
                ],
              },
            ],
          },
        ],
        order: [['id', 'DESC']],
      });

      const formatted = folders.map((f) => {
        const j = f.toJSON();
        const items = j.items || [];
        return {
          id: j.id,
          folderId: j.id,
          name: j.name,
          notes: j.notes || '',
          itemCount: items.length,
          coverImages: items
            .map((it) => helper.toImageUrl(req, it.property?.propertiesPhotos?.[0]?.image))
            .filter(Boolean)
            .slice(0, 4),
          createdAt: j.createdAt,
          updatedAt: j.updatedAt,
        };
      });

      return helper.success(res, 'Wishlist folders fetched', formatted);
    } catch (error) {
      console.log('getWishlistFolders error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  createWishlistFolder: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        name: 'required|minLength:1|maxLength:255',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const userId = req.auth.id;
      const folder = await wishlistFolders.create({
        userId,
        name: String(req.body.name).trim(),
        notes: req.body.notes || null,
      });

      return helper.success(res, 'Wishlist folder created successfully', folder);
    } catch (error) {
      console.log('createWishlistFolder error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  updateWishlistFolder: async (req, res) => {
    try {
      const userId = req.auth.id;
      const folderId = Number(req.params.folderId || req.body.folderId);
      if (!folderId) return helper.failed(res, 'folderId is required');

      const folder = await wishlistFolders.findOne({ where: { id: folderId, userId } });
      if (!folder) return helper.failed(res, 'Wishlist folder not found');

      const updateData = {};
      if (req.body.name !== undefined) {
        const trimmed = String(req.body.name).trim();
        if (!trimmed) return helper.failed(res, 'Folder name cannot be empty');
        updateData.name = trimmed;
      }
      if (req.body.notes !== undefined) {
        updateData.notes = req.body.notes;
      }

      await folder.update(updateData);
      if (updateData.name) {
        await wishlists.update(
          { wishlistName: updateData.name },
          { where: { folderId: folder.id, userId } }
        );
      }

      return helper.success(res, 'Wishlist folder updated successfully', folder);
    } catch (error) {
      console.log('updateWishlistFolder error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  deleteWishlistFolder: async (req, res) => {
    try {
      const userId = req.auth.id;
      const folderId = Number(req.params.folderId || req.body.folderId);
      if (!folderId) return helper.failed(res, 'folderId is required');

      const folder = await wishlistFolders.findOne({ where: { id: folderId, userId } });
      if (!folder) return helper.failed(res, 'Wishlist folder not found');

      if (req.query.keepItems == 1 || req.body.keepItems === true) {
        await wishlists.update({ folderId: null }, { where: { folderId, userId } });
      } else {
        await wishlists.destroy({ where: { folderId, userId } });
      }
      await folder.destroy();

      return helper.success(res, 'Wishlist folder deleted successfully', { folderId });
    } catch (error) {
      console.log('deleteWishlistFolder error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  moveWishlistItem: async (req, res) => {
    try {
      const userId = req.auth.id;
      const wishlistId = Number(req.params.wishlistId || req.body.wishlistId);
      if (!wishlistId) return helper.failed(res, 'wishlistId is required');

      const item = await wishlists.findOne({ where: { id: wishlistId, userId } });
      if (!item) return helper.failed(res, 'Wishlist item not found');

      const updateData = {};
      if (req.body.folderId !== undefined) {
        if (req.body.folderId === null || req.body.folderId === '') {
          updateData.folderId = null;
        } else {
          const targetFolder = await wishlistFolders.findOne({
            where: { id: Number(req.body.folderId), userId },
          });
          if (!targetFolder) return helper.failed(res, 'Target wishlist folder not found');
          updateData.folderId = targetFolder.id;
          updateData.wishlistName = req.body.wishlistName || targetFolder.name;
        }
      }
      if (req.body.wishlistName !== undefined) updateData.wishlistName = req.body.wishlistName;
      if (req.body.notes !== undefined) updateData.notes = req.body.notes;

      await item.update(updateData);
      return helper.success(res, 'Wishlist item updated successfully', item);
    } catch (error) {
      console.log('moveWishlistItem error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * FAQs (Help & Support Screen)
   */
  getFaqs: async (req, res) => {
    try {
      const whereClause = { status: 'Active' };
      if (req.query.category) {
        whereClause.category = req.query.category;
      }
      if (req.query.targetAudience) {
        whereClause.targetAudience = req.query.targetAudience;
      }

      const list = await faqs.findAll({
        where: whereClause,
        order: [['sortOrder', 'ASC'], ['id', 'ASC']],
      });

      return helper.success(res, 'FAQs fetched successfully', list);
    } catch (error) {
      console.log('getFaqs error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Persistent User Block / Unblock (Moderation)
   */
  toggleBlockUser: async (req, res) => {
    try {
      const blockerId = req.auth.id;
      const blockedUserId = Number(
        req.params.blockedUserId || req.body.blockedUserId || req.body.userId || req.body.blockTo
      );
      if (!blockedUserId) return helper.failed(res, 'blockedUserId is required');
      if (blockedUserId === blockerId) return helper.failed(res, 'Cannot block yourself');

      const target = await users.findByPk(blockedUserId, { attributes: ['id', 'name'] });
      if (!target) return helper.failed(res, 'User not found');

      const action = String(req.body.action || 'toggle').toLowerCase();
      const existing = await blockedUsers.findOne({ where: { blockerId, blockedUserId } });

      let isBlocked = false;
      if (action === 'unblock' || (action === 'toggle' && existing)) {
        if (existing) await existing.destroy();
        isBlocked = false;
      } else {
        if (!existing) {
          await blockedUsers.create({
            blockerId,
            blockedUserId,
            reason: req.body.reason || null,
          });
        }
        isBlocked = true;
      }

      return helper.success(
        res,
        isBlocked ? 'User blocked successfully' : 'User unblocked successfully',
        { blockedUserId, isBlocked }
      );
    } catch (error) {
      console.log('toggleBlockUser error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  unblockUser: async (req, res) => {
    req.body = { ...(req.body || {}), action: 'unblock' };
    return module.exports.toggleBlockUser(req, res);
  },

  getBlockedUsers: async (req, res) => {
    try {
      const blockerId = req.auth.id;
      const rows = await blockedUsers.findAll({
        where: { blockerId },
        order: [['id', 'DESC']],
        raw: true,
      });
      const ids = rows.map((r) => r.blockedUserId);
      const usersList = ids.length
        ? await users.findAll({
            where: { id: ids },
            attributes: ['id', 'name', 'image', 'role'],
            raw: true,
          })
        : [];
      const uMap = new Map(usersList.map((u) => [u.id, u]));

      const formatted = rows.map((r) => {
        const u = uMap.get(r.blockedUserId) || { id: r.blockedUserId, name: 'User' };
        return {
          id: r.id,
          blockedUserId: r.blockedUserId,
          reason: r.reason || null,
          blockedAt: r.createdAt,
          user: { ...u, image: helper.toImageUrl(req, u.image) },
        };
      });

      return helper.success(res, 'Blocked users fetched', formatted);
    } catch (error) {
      console.log('getBlockedUsers error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },

  /**
   * Report User, Property, or Conversation/Message
   */
  reportUser: async (req, res) => {
    try {
      const v = new Validator(req.body, {
        reason: 'required|string',
      });
      const errors = await helper.checkValidation(v);
      if (errors) return helper.failed(res, errors);

      const reporterId = req.auth.id;
      const propertyId = req.body.propertyId ? Number(req.body.propertyId) : null;
      const roomId = req.body.roomId ? Number(req.body.roomId) : null;
      const messageId = req.body.messageId ? Number(req.body.messageId) : null;
      let reportedUserId =
        req.body.reportedUserId || req.body.userId
          ? Number(req.body.reportedUserId || req.body.userId)
          : null;

      // Auto-resolve reportedUserId from message or chatRoom if reporting a chat/message
      if (!reportedUserId && messageId) {
        const msg = await messages.findByPk(messageId, { raw: true });
        if (msg) {
          reportedUserId =
            Number(msg.senderId) === Number(reporterId) ? msg.receiverId : msg.senderId;
        }
      }
      if (!reportedUserId && roomId) {
        const room = await chatRoom.findByPk(roomId, { raw: true });
        if (room) {
          reportedUserId =
            Number(room.senderId) === Number(reporterId) ? room.receiverId : room.senderId;
        }
      }
      if (!reportedUserId && propertyId) {
        const prop = await properties.findByPk(propertyId, { attributes: ['hostId'], raw: true });
        if (prop) reportedUserId = prop.hostId;
      }

      if (!reportedUserId && !propertyId && !roomId && !messageId) {
        return helper.failed(
          res,
          'At least one target (reportedUserId, propertyId, roomId, or messageId) is required'
        );
      }

      const report = await reportUser.create({
        reporterId,
        reportedUserId,
        propertyId,
        roomId,
        messageId,
        reason: req.body.reason,
        description: req.body.description || '',
      });

      return helper.success(res, 'Report submitted successfully. Our team will review it.', report);
    } catch (error) {
      console.log('reportUser error:', error);
      return helper.error(res, 'Something went wrong');
    }
  },
};
