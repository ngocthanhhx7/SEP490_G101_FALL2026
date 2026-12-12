import { it, expect, jest } from '@jest/globals';
jest.unstable_mockModule('../../src/models/notification.model.js',()=>({notificationModels:c=>c.models}));
const { createMongoNotificationRepository }=await import('../../src/services/notifications/mongo-notification.repository.js');
const U='1'.repeat(24),O='2'.repeat(24),B='3'.repeat(24),N='a'.repeat(64);
function fixture({recipient=U,owner=U}={}){
  const Notification={findOne:filter=>({select:()=>({lean:async()=>filter._id===N&&filter.recipientId===recipient?{deepLink:'/account/bookings/'+B}:null})})};
  const connection={models:{Notification,NotificationEvent:{}},db:{collection:name=>({findOne:async filter=>name==='bookings'&&String(filter._id)===B&&String(filter.customerId)===owner?{_id:B}:null})}};
  return createMongoNotificationRepository({connection,cursorSecret:'synthetic-unit-test-key-32-bytes-long'});
}
it('NOT-REPO-01-UTCID01 resolves an owned booking',async()=>expect(await fixture().resolve({recipientId:U,roles:['CUSTOMER'],notificationId:N})).toEqual({to:'/account/bookings/'+B}));
it('NOT-REPO-01-UTCID02 refuses a notification owned by another recipient',async()=>expect(await fixture({recipient:O}).resolve({recipientId:U,roles:['CUSTOMER'],notificationId:N})).toBeNull());
it('NOT-REPO-01-UTCID03 hides a booking no longer owned by recipient',async()=>expect(await fixture({owner:O}).resolve({recipientId:U,roles:['CUSTOMER'],notificationId:N})).toEqual({to:null}));