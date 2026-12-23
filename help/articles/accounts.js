// Munetios Help Center: Munetios Accounts.
window.MunetiosHelp.add("accounts", [
  { s: "accounts-create", t: "Create a Munetios account", p: true, k: "sign up register new account munetios.com address external email google",
    d: "Register an @munetios.com address with a Mail mailbox, or use an email address you already have.",
    b: `## Choose an address
- An @munetios.com address is a personal account that comes with a Munetios Mail mailbox. System mailboxes and reserved addresses can't be claimed.
- You can also sign up with an email address at another provider. You'll enter a single-use verification code that expires after 10 minutes. These accounts get a forwarding address in Mail.
- Sign in with Google is available when it's set up for your Munetios installation.
## Create the account
1. Open any Munetios app and choose Sign in, or open the sign-in page directly.
2. Choose Create an account.
3. Enter the address you want and a password with at least 12 characters.
4. If you used an external address, enter the verification code from your email.
5. Finish the remaining steps. You're signed in when you're done.
> Your password is stored only as a salted scrypt hash. Munetios never stores the password itself.`,
    r: ["accounts-sign-in", "accounts-2fa", "mail-get-started"], q: [["Can I use Munetios apps without an account?", "Yes. Most apps work as a guest and keep your data on your device. Signing in adds encrypted sync and sharing."]] },
  { s: "accounts-sign-in", t: "Sign in and sign out", p: true, k: "login logout sign in sign out signed out dialog session",
    d: "Sign in to sync and share, and what happens when a session ends.",
    b: `## Sign in
1. Choose Sign in in the app's account menu, or open the sign-in page.
2. Enter your email address and password, or use Sign in with Google if your account uses it.
3. If two-factor authentication is on, enter the six-digit code from your authenticator app or a recovery code.
On a new device you enter your password once so it can decrypt your synced data. After that, sync is automatic.
## Sign out
Open the account menu in the top corner of any app and choose Sign out. Signing out of the last account signs you out completely.
## "You've been signed out"
When a session ends on one device, apps show a "You've been signed out" dialog and keep your local data. Sign in again to resume syncing.
> Sessions expire after seven days. You can review signed-in devices in [Account security](#/a/accounts-devices).`,
    r: ["accounts-multiple", "accounts-devices", "troubleshooting-sign-in"] },
  { s: "accounts-password", t: "Change or reset your password", p: true, k: "forgot password reset change password recovery email",
    d: "Change your password in Security, or reset it if you forgot it.",
    b: `## Change your password
1. Open Account settings and go to Security.
2. Choose Change password, then enter your current and new password. New passwords need at least 12 characters.
Changing your password signs out your other devices.
## Forgot your password
Use the reset option on the sign-in page and follow the steps sent to your email address.
> Munetios can't decrypt end-to-end encrypted sync data without your password's key. Data that's still on your devices stays there, and it uploads again after you sign in. Keep a password manager or a written backup.`,
    r: ["accounts-recovery-email", "accounts-2fa", "privacy-encryption"], q: [["Why can't Munetios recover my encrypted data?", "Your password unlocks the key that decrypts your synced data on your devices. Munetios never has that key."]] },
  { s: "accounts-2fa", t: "Turn on two-factor authentication", k: "2fa two-factor authenticator totp code security",
    d: "Protect your account with six-digit authenticator codes.",
    b: `## Set up an authenticator
1. Open Account settings and go to Security.
2. Choose Set up authenticator and enter your password.
3. Scan the QR code with your authenticator app, or type the setup key.
4. Enter the six-digit code to turn on two-factor authentication. Setup expires after 10 minutes.
5. Download your recovery codes and keep them somewhere safe.
## How codes work
Codes use 30-second periods with a one-step clock tolerance, and each code works only once. Turning on two-factor authentication signs out your other devices.
> There's no email recovery or administrator bypass for two-factor authentication. Keep your recovery codes.`,
    r: ["accounts-recovery-codes", "accounts-devices", "privacy-account-security"] },
  { s: "accounts-recovery-codes", t: "Use and replace recovery codes", k: "recovery codes backup codes lost phone authenticator",
    d: "Sign in with a recovery code when you can't use your authenticator.",
    b: `## Sign in with a recovery code
When you're asked for a two-factor code, enter one of your recovery codes instead. Each code works once.
## Get new codes
1. Open Account settings and go to Security.
2. Generate new recovery codes and download them.
Generating new codes invalidates the old ones.`,
    r: ["accounts-2fa", "accounts-sign-in"] },
  { s: "accounts-recovery-email", t: "Add a recovery email", k: "recovery email forgot email address",
    d: "A recovery email can send you your sign-in address if you forget it.",
    b: `## Add one
1. Open Account settings and go to Security.
2. Add a recovery email at another provider and verify it.
## Forgot which email you signed in with
Choose Forgot email? on the sign-in page. Munetios sends your sign-in address to your verified recovery email.`,
    r: ["accounts-password", "accounts-2fa"] },
  { s: "accounts-devices", t: "Review signed-in devices", k: "devices sessions sign out everywhere security",
    d: "See where you're signed in and sign out of any device.",
    b: `## Review devices
1. Open Account settings and go to Security.
2. Review the list of signed-in devices.
3. Sign out of any device, or all of them at once.
Sessions expire after seven days. Changing your password or turning on two-factor authentication signs out your other devices.`,
    r: ["accounts-2fa", "accounts-password"] },
  { s: "accounts-profile", t: "Change your name, picture, and birthday", k: "profile name photo picture avatar birthday",
    d: "Update how you appear across Munetios apps.",
    b: `## Edit your profile
1. Open Account settings. The Account page opens.
2. Change your name, or upload a profile picture. Pictures are cropped to 256 × 256 pixels.
3. Add an optional birthday. It appears in Munetios Calendar.
The Account page also shows your member-since date and lets you change your email address.`,
    r: ["calendar-birthdays", "accounts-create"] },
  { s: "accounts-sync", t: "Choose what syncs", p: true, k: "sync settings categories turn off sync storage",
    d: "Turn sync on or off for this device and choose which data syncs.",
    b: `## Sync settings
1. Open Account settings and go to Sync.
2. Turn sync on or off for this device.
3. Choose what syncs, see storage used by category, or choose Sync now.
## What can sync
- Search history, appearance, search and voice settings, shortcuts, and favorites.
- Workspaces, Munetios Office folders, documents, spreadsheets, and media.
- Data from Tasks, SupaNotes, Meals, Maps, Calendar, and Photos.
## Sync options
Choose a background sync interval from 30 seconds to 15 minutes, sync when the connection returns, sync in background tabs, and sync on data-saving connections.`,
    r: ["accounts-sync-status", "accounts-storage", "privacy-encryption"] },
  { s: "accounts-sync-status", t: "Understand sync status messages", k: "synced syncing paused couldn't sync saved locally",
    d: "What Synced, Syncing, Paused, and Couldn't sync mean.",
    b: `## Status in the account menu
- Synced: everything on this device is in your account.
- Syncing…: changes are uploading or downloading.
- Sync is paused on this device: sync is turned off here. Your cloud copies stay.
- Couldn't sync. Saved locally instead: your changes are safe on this device and sync retries later.
## When sync waits
Updating and syncing share a budget per session, by default 400 requests per 10 minutes. When it's reached, sync waits and resumes on its own.`,
    r: ["accounts-sync", "troubleshooting-sync"] },
  { s: "accounts-storage", t: "Storage for synced data", k: "50 gb storage quota full space",
    d: "Each account has 50 GB of encrypted sync storage.",
    b: `## How storage is counted
Storage is measured as stored ciphertext. Items that don't fit stay on your device and sync retries later, while other items keep uploading.
## Free up space
- See storage by category in Account settings > Sync.
- Delete synced data you don't need, or remove large photos and videos.
- Munetios Drive has its own 50 GB of storage per account.`,
    r: ["drive-storage", "photos-storage", "accounts-sync"] },
  { s: "accounts-multiple", t: "Use more than one account", k: "switch accounts add account multiple accounts",
    d: "Stay signed in to several accounts and switch between them.",
    b: `## Add and switch
1. Open the account menu.
2. Choose Add account to sign in to another account, or Switch accounts to pick one you're already signed in to.
Local data is kept separately for each account and for guest mode, so switching never mixes your data.`,
    r: ["accounts-sign-in", "accounts-workspaces"] },
  { s: "accounts-workspaces", t: "Organize Munetios Office with workspaces", k: "workspaces personal school work",
    d: "Keep documents separate, for example Personal, School, and Work.",
    b: `## Manage workspaces
1. Open Account settings and go to Workspaces.
2. Create, rename, open, or delete workspaces.
Workspaces sync to all your devices. A workspace must be empty before you can delete it, and Personal can't be deleted.`,
    r: ["omniwrite-get-started", "accounts-multiple"] },
  { s: "accounts-export", t: "Export your data", k: "export download json data portability",
    d: "Download the data on this device that syncs to your account.",
    b: `## Export
1. Open Account settings and go to Data & privacy.
2. Choose Export your data.
3. Pick readable or compact JSON, and choose whether to include search history, appearance, shortcuts, and your email address.`,
    r: ["accounts-delete-data", "privacy-your-data"] },
  { s: "accounts-delete-data", t: "Delete synced data", k: "delete synced data remove cloud copies",
    d: "Remove your encrypted data from Munetios servers without touching your devices.",
    b: `## Delete synced data
1. Open Account settings and go to Data & privacy.
2. Choose Delete synced data and confirm.
Your devices keep their data and upload it again the next time they sync, unless you turn sync off first.`,
    r: ["accounts-delete", "accounts-export"] },
  { s: "accounts-delete", t: "Delete your account", k: "delete account close account remove",
    d: "Permanently delete your account and its synced data.",
    b: `## Delete
1. Open Account settings and go to Data & privacy.
2. Choose Delete account and enter your password.
Your account and its synced data are deleted permanently. Data on your devices stays.
> Export anything you want to keep first. Deleting can't be undone.`,
    r: ["accounts-export", "accounts-delete-data"] },
]);
