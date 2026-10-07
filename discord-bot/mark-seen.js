// Run once to mark all existing notifications as seen so the bot only alerts on new ones.
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const fs = require('fs');
const path = require('path');
const { fetchNotifications, getAuthorizedCorps } = require('./esi');

const SEEN_FILE = path.join(__dirname, 'data', 'seen-notifications.json');

(async () => {
  const corps = getAuthorizedCorps();
  const seen = {};

  for (const corpId of corps) {
    console.log(`Fetching notifications for corp ${corpId}…`);
    const notifs = await fetchNotifications(corpId).catch(e => { console.error(e.message); return []; });
    seen[corpId] = notifs.map(n => String(n.notification_id));
    console.log(`  Marked ${seen[corpId].length} notifications as seen`);
  }

  fs.writeFileSync(SEEN_FILE, JSON.stringify(seen, null, 2));
  console.log('Done. Restart the bot — it will only alert on new notifications from now on.');
})();
