var express = require('express');
var router = express.Router();
const authenticateHeader = require('../middleware/authMiddleware').authenticateHeader;
const authenticateJWT = require('../middleware/authMiddleware').authenticateJWT;
const optionalAuthenticateJWT = require('../middleware/authMiddleware').optionalAuthenticateJWT;

const authController = require('../controllers/apis/authController');
const userController = require('../controllers/apis/userController');
const hostController = require('../controllers/apis/hostController');
const propertiesController = require('../controllers/apis/propertiesController');
const bookingController = require('../controllers/apis/bookingController');

module.exports = (io) => {
  // ─── Public Routes (No Auth Needed) ───
  router.get('/encryption', authController.encryption);
  router.post('/fileUpload', authController.fileUpload);
  router.get('/getCms', authController.getCms);
  router.get('/resetPasswordPage', authController.resetPasswordPage);
  router.post('/resetPassword', authController.resetPassword);

  // Catalogs (Public & Authenticated access)
  router.get('/getPropertyTypes', authController.getPropertyTypes);
  router.get('/propertyTypes', authController.getPropertyTypes);
  router.get('/getAmenities', authController.getAmenities);
  router.get('/amenities', authController.getAmenities);
  router.get('/getAnimals', authController.getAnimals);
  router.get('/animals', authController.getAnimals);
  router.get('/friendlyAnimals', authController.getAnimals);
  router.get('/getFaqs', userController.getFaqs);
  router.get('/faqs', userController.getFaqs);

  // Public Property Discovery & Availability
  router.get('/home', optionalAuthenticateJWT, userController.home);
  router.get('/getProperties', optionalAuthenticateJWT, propertiesController.getProperties);
  router.get('/properties', optionalAuthenticateJWT, propertiesController.getProperties);
  router.get('/propertyDetail/:propertyId', optionalAuthenticateJWT, propertiesController.propertyDetail);
  router.get('/getPropertyReviews/:propertyId', optionalAuthenticateJWT, propertiesController.getPropertyReviews);
  router.get('/propertyAvailability/:propertyId', optionalAuthenticateJWT, bookingController.getPropertyAvailability);

  // Auth Providers Discovery
  router.get('/auth/providers', authController.getAuthProviders);

  // ─── Header Auth (secret_key & publish_key) ───
  router.use(authenticateHeader);
  router.post('/sendOtp', authController.sendOtp);
  router.post('/verifyOtp', authController.verifyOtp);
  router.post('/socialLogin', authController.socialLogin);
  router.post('/auth/google', authController.googleLogin);
  router.post('/auth/apple', authController.appleLogin);
  router.post('/auth/uaePass', authController.uaePassLogin);
  router.post('/guestLogin', authController.guestLogin);
  router.post('/forgotPassword', authController.forgotPassword);

  // ─── JWT Authenticated Routes ───
  router.use(authenticateJWT);

  // User Profile & Settings
  router.post('/logout', authController.logout);
  router.delete('/accountDeleted', authController.accountDeleted);
  router.patch('/notificationOnOff', authController.notificationOnOff);
  router.put('/completeProfile', authController.completeProfile);
  router.get('/getProfile', authController.getProfile);
  router.put('/editProfile', authController.editProfile);
  router.put('/setAccountType', authController.setAccountType);
  router.put('/updatePermissions', authController.updatePermissions);
  router.post('/contactUs', authController.contactUs);
  router.get('/notificationList', authController.notificationList);
  router.patch('/notifications/:id/read', authController.markNotificationRead);
  router.put('/markNotificationRead/:id', authController.markNotificationRead);
  router.delete('/notifications/:id', authController.deleteNotification);
  router.delete('/clearNotification', authController.clearNotification);

  // Moderation (Block, Unblock & Report)
  router.post('/blockUser', userController.toggleBlockUser);
  router.post('/unblockUser', userController.unblockUser);
  router.delete('/blockedUsers/:blockedUserId', userController.unblockUser);
  router.get('/blockedUsers', userController.getBlockedUsers);
  router.post('/reportUser', userController.reportUser);
  router.post('/reportChat', userController.reportUser);

  // Wishlists / Saved Properties & Folders
  router.post('/toggleWishlist', userController.toggleWishlist);
  router.post('/addWishlist', userController.addWishlist);
  router.get('/getWishlist', userController.getWishlist);
  router.get('/wishlist', userController.getWishlist);
  router.delete('/removeWishlist', userController.removeWishlist);
  router.delete('/removeWishlist/:wishlistId', userController.removeWishlist);
  router.post('/removeWishlist', userController.removeWishlist);
  router.get('/wishlists/folders', userController.getWishlistFolders);
  router.post('/wishlists/folders', userController.createWishlistFolder);
  router.put('/wishlists/folders/:folderId', userController.updateWishlistFolder);
  router.delete('/wishlists/folders/:folderId', userController.deleteWishlistFolder);
  router.put('/wishlists/:wishlistId', userController.moveWishlistItem);
  router.put('/wishlists/:wishlistId/move', userController.moveWishlistItem);

  // Host Onboarding, Calendar, Profile & Documents
  router.get('/hostHome', hostController.hostHome);
  router.get('/host/profile', hostController.getHostProfile);
  router.post('/host/profilePhoto', hostController.updateHostProfilePhoto);
  router.get('/host/documents', hostController.getHostDocuments);
  router.post('/host/documents/replace', hostController.replaceHostDocument);
  router.get('/host/calendar/:propertyId', hostController.getHostCalendar);
  router.post('/host/calendar/:propertyId', hostController.updateHostCalendar);
  router.put('/host/calendar', hostController.updateHostCalendar);
  router.post('/host/submitVerification', hostController.submitVerification);
  router.post('/host/submitPayoutAccount', hostController.submitPayoutAccount);
  router.post('/host/submitHolidayHomePermit', hostController.submitHolidayHomePermit);
  router.get('/host/onboardingProgress', hostController.getOnboardingProgress);
  router.get('/host/uaeBanks', hostController.getUaeBanks);
  router.get('/host/support', hostController.getHostSupport);

  // Host Property Management (Add, Edit, Publish/Unpublish, Settings, Delete)
  router.post('/addProperty', propertiesController.addProperties);
  router.post('/addProperties', propertiesController.addProperties);
  router.put('/editProperty', propertiesController.editProperties);
  router.put('/editProperties', propertiesController.editProperties);
  router.patch('/host/listing/:propertyId/status', propertiesController.updatePropertyStatus);
  router.post('/host/listing/status', propertiesController.updatePropertyStatus);
  router.put('/host/listing/:propertyId/settings', propertiesController.updatePropertySettings);
  router.put('/editPropertySettings', propertiesController.updatePropertySettings);
  router.delete('/deleteProperty/:propertyId', propertiesController.deleteProperty);

  // Checkout, Promos, Bookings, Booking Changes & Check-in
  router.post('/validatePromo', bookingController.validatePromo);
  router.post('/applyPromoCode', bookingController.validatePromo);
  router.post('/createBooking', bookingController.createBooking);
  router.post('/payBooking', bookingController.payBooking);
  router.get('/getUserBookings', bookingController.getUserBookings);
  router.get('/getProviderBookings', bookingController.getProviderBookings);
  router.get('/getBookingDetail/:id', bookingController.getBookingDetail);
  router.get('/bookingCheckIn/:bookingId', bookingController.getBookingCheckIn);
  router.post('/cancelBooking', bookingController.cancelBooking);
  router.post('/acceptRejectRequest', bookingController.acceptRejectRequest);
  router.post('/requestBookingChange', bookingController.requestBookingChange);
  router.post('/respondBookingChange', bookingController.respondBookingChange);
  router.post('/cancelBookingChange', bookingController.cancelBookingChange);
  router.get('/bookingChanges/:bookingId', bookingController.getBookingChanges);
  router.get('/bookingChanges', bookingController.getBookingChanges);

  // Reviews (Guest Ratings + Photos, Host Replies, Host-to-Guest Reviews)
  router.post('/giveRating', bookingController.giveRating);
  router.post('/addReview', bookingController.giveRating);
  router.post('/host/replyReview', bookingController.replyReview);
  router.post('/host/reviewGuest', bookingController.reviewGuest);
  router.get('/guestReviews/:guestId', bookingController.getGuestReviews);

  return router;
};
