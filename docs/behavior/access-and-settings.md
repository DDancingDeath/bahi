# Sign-in, team, roles & access, settings and the app shell

> Part of the [behavior spec](README.md). Describes main as of 59933181 (10 Dec 2026).

Roles as stored and shown: `owner` = **Owner** (मालिक), `manager` = **Manager** (मैनेजर), `staff` = **Member** (सदस्य; the
screen never says "staff"). "Aadhat" (आढ़त) is the shop business; "Rentals" (किराया) the second business.

## Start-up

### B-ACC-001 Start-up screen
- **Behavior:** Opening the app shows the Bahi logo with a page turning over it, a thin bar filling, and a step line: "Starting…", then "Checking sign-in…", then "Loading your data…" (Hindi when the phone's saved language is Hindi; before the language is known it says "Loading…" / "ऐप खुल रहा है…"). From 2.5 s a short line under it changes every 3 s ("Opening your bahi…", "Turning the pages…", "Almost there…"). Only when the app is still not up 12 s after the page started **and** no step moved for 8 s does it add "Slow internet. Still opening, please wait." and a **Try again** button; the next step hides them again. Time with the app in the background doesn't count. A start that failed (an app file did not load, the screens did not load, or nothing moved for 20 s after 30 s, or for 10 s after an error) reloads the page once by itself ("Trying again…"); another failure within 2 minutes shows "The app did not open." and **Try again**, which then first fetches the app's files again over the cached ones (nothing is deleted; the shop's data is not touched). Offline it never reloads by itself: it says "No internet. It opens by itself when you are back online." and reloads when the phone is online again. With reduced motion the logo and bar are still. A returning signed-in phone waits at most 3 s for the server's copy of the person's profile, then opens with the phone's copy when it lets them in; if the server's copy then differs (status, role, Aadhat / Rentals) the app opens again with it. The check for a new app version starts only once this screen is gone (or 30 s after the page loaded). The screen goes as soon as the sign-in card or the app is drawn. In the Android app the system splash stays until this screen is drawn (no blank frame).
- **Who:** everyone.
- **Status:** `Decided` (D-097)
- **Source:** #508 (U-25), D-097, `www/index.html` (#bootSplash), `www/js/boot/boot-splash.js` (SLOW_AFTER_MS, FAIL_AFTER_MS, RELOAD_GAP_MS), `www/js/ui/boot-splash.js`, `www/js/boot/sw-register.js`, `www/js/utils/start-profile.js`, `www/js/main.js` (bootStep, bootProgress).

### B-ACC-002 Outdated app is blocked
- **Behavior:** When the app is below the shop's minimum, it hides its pages, stops syncing, saves nothing and shows only "Please update Bahi to continue" (आगे चलाने के लिए Bahi अपडेट करें) with "This version can't be used any more. Install the new version: your data stays safe in the shop's account." and **Get the update** (opens the download page). The minimum is `settings/app.minClientVersion` (the app's data version, CLIENT_VERSION) and, in the Android app, `settings/app.minAppVersion` (the installed APK's version, e.g. `1.0.0-rc30`; the web app and dev APKs are checked by minClientVersion only). It is checked at start (the first screen waits at most 1.5 s; a later "outdated" blocks then) and again each time the app comes back to the front (at most once in 15 minutes, one read). A minimum that can't be read never blocks. APKs up to rc30 have only the older form of this check (minClientVersion, a dialog and the sign-in card notice).
- **Who:** everyone signed in.
- **Status:** `Decided` (D-116)
- **Source:** `www/js/main.js` (blockOutdatedApp, versionSupported, checkVersionOnResume, VERSION_CHECK_WAIT_MS), `FirebaseService.isClientVersionSupported`, `www/js/utils/release-info.js` (updateRequired), `www/js/auth/authentication.js` (showUpdateRequired), `www/templates/auth.html` (#updateCard), `Helpers.blockWrites`.

## Sign-in card

### B-ACC-003 Sign-in card layout
- **Behavior:** The card shows the Bahi mark, "Bahi", "Your business, in one place", two tabs **Log in** (लॉगिन) | **Register** (नया खाता), the open form, "Continue with Google" when switched on (B-ACC-013), and language links **English | हिंदी** at the bottom (they change the language on this phone only, B-ACC-094). Switching tabs clears both forms' messages and hides any shown password. Typing in a form clears its message. The browser's own (English) field bubbles are off: an empty or wrong field is marked and gets the focus, and the card's message says what to do.
- **Who:** signed-out users.
- **Status:** `As built`
- **Source:** `www/templates/auth.html`, `www/js/auth/authentication.js` (showAuthTab, initAuthTabs, markEmpty), U-57 in #516.

### B-ACC-004 Log in with email or username
- **Behavior:** **Log in** takes "Email or username" (hint: "No email? Type the username the owner gave you.") and "Password". A value with "@" is used as the email; otherwise a valid username (3–30 small letters, numbers, `.`, `_`, `-`, starting with a letter or number; typed in any case) is turned into that shop's worker sign-in. Either field empty → "Enter your email or username, and your password" and nothing is sent. While signing in the button reads "Signing in…" and is disabled (a double tap can't submit twice). Success → toast "Logged in" and the profile check (B-ACC-009).
- **Who:** everyone with an account.
- **Status:** `As built`
- **Source:** #516 (U-56), `www/js/auth/authentication.js` (handleLogin), `www/js/utils/worker-accounts.js` (loginEmailFor, USERNAME_RE).

### B-ACC-005 Sign-in error messages
- **Behavior:** A failed sign-in shows a readable line, never Firebase's raw text: "Wrong email or password" (also for an unknown email while email-enumeration protection is on), "No account with this email", "Wrong password", "Invalid email address.", "Too many attempts. Please try again later.", "Network error. Check your internet connection.", "This account has been disabled.", "Sign-in with email is turned off for this app. Please contact the owner."; anything else "Something went wrong ({code}). Please try again."
- **Who:** signed-out users.
- **Status:** `As built`
- **Source:** #105, `www/js/auth/authentication.js` (AUTH_ERROR_KEYS, authErrorMessage).

### B-ACC-006 Wrong-try wait on this phone
- **Behavior:** The first 5 wrong tries (wrong email/password, unknown user, or Firebase's own "too many requests") on this phone are free. The 6th wrong try makes the next try wait 30 s, then 60 s, 120 s… doubling, at most 15 min. While waiting, Log in says "Too many wrong tries on this phone. Try again in N s." (or "N min", rounded up; seconds under a minute). A quiet hour forgets earlier wrong tries; a success clears them. Network and other errors don't count. A saved wait that the phone clock moved back past is ignored and cleared. The same counter covers the Register recovery try (B-ACC-012) and the Google link form (B-ACC-016).
- **Who:** signed-out users, per phone.
- **Status:** `As built`
- **Source:** #105, `www/js/utils/login-backoff.js` (LOGIN_BACKOFF), `login-backoff.test.js`.

### B-ACC-007 Show password eye
- **Behavior:** Each password field has an eye button ("Show password") that switches the field between hidden and plain text; its pressed state says which. Switching tabs, signing in and leaving the waiting card hide every password again.
- **Who:** signed-out users.
- **Status:** `As built`
- **Source:** #105, `www/js/auth/authentication.js` (togglePassword, hidePasswords).

### B-ACC-008 Forgot password
- **Behavior:** "Forgot password?" under Log in opens an "Email for the reset link" field (filled with what was typed in Log in, if empty) and **Send reset link**; tapping again closes it. Empty → "Please enter an email address". A value without "@" (a username) → "A username has no email for a reset link. Ask the owner: they can remove this account and make a new one with a new PIN." Bad format → "Please enter a valid email address". Otherwise "Sending reset email…", then "✅ Password reset email sent to {email}! Check your inbox and spam folder." or "Failed to send reset email. {reason}" (no account, network, too many resets, configuration error…). The link returns to the app's site.
- **Who:** signed-out users.
- **Status:** `As built`
- **Source:** `www/js/auth/authentication.js` (handleForgotPassword, handleSendPasswordReset).

### B-ACC-009 What happens after Firebase signs a person in
- **Behavior:** The app reads the person's profile (again from the server when it says pending, so a fresh approval is never hidden by an old offline copy). No profile → a pending profile is made (B-ACC-012). Pending → the waiting card (B-ACC-011). Rejected → signed out, "Your account was not approved. Please talk to the owner." Removed → signed out, "This account has been removed. Please contact the owner." Approved → the app starts with the profile's role and name. A profile without a status counts as approved (old profiles).
- **Who:** everyone signing in (password, username, Google).
- **Status:** `As built`
- **Source:** `www/js/auth/authentication.js` (completeSignIn), `www/js/main.js` (initializeUserData), `auth-gate.test.js`.

### B-ACC-010 Signed in on app open, but no profile
- **Behavior:** When the app opens already signed in and the account has no profile at all, it signs out and the sign-in card says "User account not found. Please register."
- **Who:** signed-in accounts without a profile.
- **Status:** `As built`
- **Source:** `www/js/main.js` (initializeUserData).

### B-ACC-011 Waiting for the owner (pending card)
- **Behavior:** A pending person stays signed in on a card "Waiting for the owner" (मालिक की मंज़ूरी बाकी): "Hello, {name}" and one line, "Ask the owner to let you in." (मालिक से कहें कि आपको ऐप में जोड़ दें।), then a small secondary **Check again** and **Sign out**. While the card shows, the app listens to the person's own profile (D-093): once the owner approves, the app starts by itself; a rejection or removal signs out with its reason, as Check again does. Coming back to the app or back online checks once more (at most every 15 s). **Check again** reads the profile from the server: still pending → "Not yet. Ask the owner to let you in."; approved → the app starts; no internet → "Network error…". **Sign out** stops the listener and returns to the Log in tab; a check still running then never opens the app. The tabs, forms and the Google button are hidden while the card shows. Nothing of the shop opens until approval.
- **Who:** pending registrations.
- **Status:** `As built`
- **Source:** #516 (U-24), D-093, `www/templates/auth.html` (#pendingCard), `www/js/auth/authentication.js` (showPending, watchPending, checkPending, leavePending), `www/js/firebase/repos/users.js` (userProfile.watch).

### B-ACC-012 Register
- **Behavior:** **Register** asks Name (max 80), Email, Password (hint "At least 6 letters or numbers") and Confirm password. Missing field → "Please fill all fields"; bad email → "Please enter a valid email address"; different passwords → "Passwords do not match"; under 6 characters → "Password must be at least 6 characters". The button reads "Creating account…" while working. Success: a pending Member profile is made (never approved by the app), the Log in tab shows "Account made. Now the owner needs to approve it." and the person sees the waiting card. If saving the profile fails, the new sign-in is undone so a retry doesn't hit "already registered". Registering an email that already has a sign-in tries that password: right password and no profile → the pending profile is made (same message); right password and a profile → "This email is already registered. Please log in."; wrong password → "This email is already registered. Log in, or tap "Forgot password?"." (with the wait text when B-ACC-006 applies).
- **Who:** anyone.
- **Status:** `As built`
- **Source:** `www/js/auth/authentication.js` (handleRegister, recoverExistingRegistration, createPendingProfile), `firestore.rules` (canCreateProfile: own pending staff profile only).

## Google sign-in

### B-ACC-013 "Continue with Google" shown
- **Behavior:** First, above the Log in | Register forms: **Continue with Google** (Google से जारी रखें), then an "or" divider, then the email/password forms (D-090). With the button hidden the forms look as before. It is on for the web and the Android app on both projects; the Android button shows only in an APK built with the Google config. With the switch off the button and its code never load. Google always shows the account chooser, so a shared phone can pick the right person.
- **Who:** signed-out users.
- **Status:** `Decided` (owner request 4 Dec 2026, PR #639; first shipped off in bbdedce1, on in #575; on top since D-090)
- **Source:** #639, `www/js/auth/authentication.js` (googleSignInMode, initGoogleSignIn), `www/js/auth/google-signin.js` (googleProvider: prompt select_account), docs/google-sign-in.md.

### B-ACC-014 A Google sign-in goes through the same approval
- **Behavior:** A new Google account gets a pending Member profile with Google's name and email, sees "Account made. Now the owner needs to approve it." and the waiting card; the owner approves as for any registration. Pending, rejected or removed Google accounts get the same answers as B-ACC-009. A Google account with no email → "This Google account has no email address. Please use email and password." The app never approves anyone.
- **Who:** anyone signing in with Google.
- **Status:** `As built`
- **Source:** `www/js/auth/google-signin.js` (finish), `www/js/auth/authentication.js` (completeSignIn).

### B-ACC-015 Web popup, redirect fallback, cancel
- **Behavior:** On the web the Google popup opens in the tap. Closing it or cancelling does nothing (no message). If the browser can't open a popup, the whole page goes to Google and comes back signed in; that sign-in is finished (profile check) before the app starts. Coming back with the browser's Back from Google's page leaves the button usable again. In the Android app the phone's own account picker is used. If the sign-in fails half way, the person is signed out again (never left signed in without a checked profile).
- **Who:** signed-out users.
- **Status:** `Decided` (D-051: the web sign-in helper is `<project>.firebaseapp.com` on every host; the redirect fallback stays)
- **Source:** #625 (D-051), `www/js/auth/google-signin.js` (start, handleError, completeRedirect, onPageShow), `authentication.js` (resumeGoogleRedirect).

### B-ACC-016 Google on an email that already has a password
- **Behavior:** When Google's email already has a password here and Firebase does not link it by itself, a form opens: "{email} already has a password here. Enter it once to add Google sign-in to this account." with the email fixed, a password field, **Link Google and sign in** and **Not now**. A right password adds Google to that same account (same profile, role and approval) and runs the profile check; a wrong one shows the login error (and the shared wait). **Not now** forgets the Google credential. A Google account already on another account → "This Google account is already linked to another account here."
- **Who:** people with an email/password account.
- **Status:** `As built`
- **Source:** `www/js/auth/google-signin.js` (openLink, submitLink), docs/google-sign-in.md "Account linking".

### B-ACC-017 Google error messages
- **Behavior:** Console setup missing (provider off, domain not allowed, Android DEVELOPER_ERROR…) → "Google sign-in is not set up yet. Please use email and password."; network → "Network error. Check your internet connection."; other failures → "Google sign-in did not finish. Please try again."; an unknown code → "Something went wrong ({code}). Please try again."
- **Who:** signed-out users.
- **Status:** `As built`
- **Source:** `www/js/auth/google-signin.js` (googleErrorAction).

## Sign-in past the daily read limit (D-084)

### B-ACC-018 Sign-in still works past the free daily read limit
- **Behavior:** When the shop has used its free daily data allowance, sign-in and app start still work as usual: the profile, settings, the team list, drafts, auto-save, items, rate history, History, Today and the cash pages load fresh from the server (never the phone's old copy). If the server gives no answer within 20 s, the usual error shows. It costs the same reads; it is not a way round the limit.
- **Who:** everyone.
- **Status:** `Decided` (D-084)
- **Source:** #656, `www/js/firebase/core/resilient-get.js` (getResilient, snapshotOnce, SNAPSHOT_FALLBACK_TIMEOUT_MS), `resilient-get.test.js`.

### B-ACC-019 A new account's pending profile past the limit
- **Behavior:** Past the limit, a new registration or new Google account still gets its waiting-to-join profile (B-ACC-011). An existing profile is never overwritten.
- **Who:** new accounts.
- **Status:** `Decided` (D-084)
- **Source:** #656, `www/js/firebase/repos/users.js` (createProfileIfMissing).

### B-ACC-020 Other errors stay as they were
- **Behavior:** A refusal for any other reason (no permission, offline) shows its usual message. The data-limit notice stays one bell row a day for owners and managers, never a banner (B-APP-071).
- **Who:** everyone.
- **Status:** `Decided` (D-084, D-071)
- **Source:** #656, #644, `resilient-get.js`, docs/project/DECISIONS.md D-071.

## Roles

### B-ACC-021 The three roles
- **Behavior:** Every approved person has one Aadhat role: Owner, Manager or Member. There are no custom role names; the owner configures what Managers and Members may do (Roles & access), never the Owner. A shop may have several owners and always has at least one (B-ACC-031). A profile with an unknown role gets Member access in the app (the rules refuse unknown roles anyway).
- **Who:** —
- **Status:** `Decided` (#84 owner decision "control this from the app itself, role wise"; D-020 several owners)
- **Source:** docs/role-permissions.md "Roles", `www/js/utils/role-access.js` (CONFIGURABLE_ROLES, accessFor).

### B-ACC-022 The owner sees and does everything
- **Behavior:** An owner has every page, number, rate and switch on, no History limit and no edit window. Every money change by an owner still keeps its record (edit record, payment, write-off or delete), like anyone's.
- **Who:** owners.
- **Status:** `Decided` (#84; OD-14 / D-017)
- **Source:** `www/js/utils/role-access.js` (OWNER_ACCESS), `firestore.rules`.

## Settings › Team: people

### B-ACC-023 Team is the owner's one place for people
- **Behavior:** Settings › **Team** (टीम) shows only for owners. It has **People** ("Waiting to join, everyone's role (also in Rentals), password reset and removing someone from the shop.") with **Show people**, **Add a worker without email**, and **Roles & access**. **Show people** reads the people once and draws: Waiting to join, Active users, Removed and rejected (only when any), and the **Aadhat and Rentals** table. Opening Team marks the first-run step "Add your team" as done on this phone. A direct link to Team for anyone else shows the Settings list instead.
- **Who:** owners.
- **Status:** `As built`
- **Source:** #516 (U-54), `www/templates/settings.html` (#settingsTeam), `www/js/modules/admin.js` (renderTeam, peopleListsHtml), `www/js/main.js` (team.showPeople).

### B-ACC-024 Waiting to join: approve with role, Aadhat and Rentals
- **Behavior:** Each waiting person shows name, email (or "Username: x"), a **Pending** tag and: a role picker (**Member**, **Manager**; a username/PIN account only Member; never Owner), an **Aadhat** switch and a **Rentals** switch filled from the role's defaults in Roles & access (changing the role refills them), **Approve** and **Reject**. Empty list: "No pending registrations". **Approve** with both switches off → "Keep Aadhat or Rentals on for each person." and nothing is saved. Approve saves the role, Aadhat on/off and Rentals (at the role's level: Manager → Rentals manager, Member → Rentals member; off = none) and shows "User approved as {role}".
- **Who:** owners.
- **Status:** `Decided` (D-086 approve with Role, Aadhat and Rentals together; D-020 "a pending person is approved first")
- **Source:** #660, `www/js/modules/admin.js` (userActionsHtml, pendingRoleChanged, approveUser).

### B-ACC-025 Reject a registration
- **Behavior:** **Reject** asks "Are you sure you want to reject this user?" (title "Reject user", red **Reject**). The profile is kept as rejected (not deleted), so the person can't register again; when they sign in they are signed out with "Your account was not approved. Please talk to the owner." Toast "User rejected".
- **Who:** owners.
- **Status:** `Decided` (#84)
- **Source:** `www/js/services/user-admin.js` (rejectUser), docs/role-permissions.md "People: remove, reject, restore".

### B-ACC-026 Active people list
- **Behavior:** Each approved person shows name ("(You)" on your own row), email or "Username: x", a role tag (Owner highlighted) and, for the first owner, a **Founder** (पहला मालिक) tag. Buttons: **Edit role** (not on a username/PIN Member, who has no other choice), **Make founder** (B-ACC-033), **Reset password** (not for username/PIN accounts) and **Remove from shop**. Your own row as owner has only **Edit role** (to step down). Acting on your own account otherwise → "You can't change your own account here".
- **Who:** owners.
- **Status:** `As built`
- **Source:** `www/js/modules/admin.js` (userHtml, userActionsHtml, ownRoleActionHtml), `www/js/services/user-admin.js` (canManage).

### B-ACC-027 Edit role
- **Behavior:** **Edit role** opens "Role for {name}" ("An owner has full control: money, settings, people, deleting bills.") with **Member**, **Manager**, **Owner** (the current one shown as "{role} (now)") and Cancel. Picking the current role does nothing. A plain change (Member ↔ Manager) asks "Change {name}'s role from {old} to {new}?" (**Change role**) and shows "Role changed to {role}". When the person has a Rentals role, it moves to the new role's level. A pending person → "Approve this person first, then change their role."
- **Who:** owners.
- **Status:** `Decided` (D-020)
- **Source:** #525, `www/js/modules/admin.js` (showChangeRole, pickRole, confirmRoleChange), `www/js/utils/owner-roles.js` (roleChangeCheck).

### B-ACC-028 Make someone owner
- **Behavior:** Picking **Owner** for an approved person asks, in red: "{name} will get full control: money, settings, people, deleting bills. Make owner?" (**Make owner**). Only approved people can be made owner; a new sign-up is never one tap from full control (approve first, then Edit role).
- **Who:** owners.
- **Status:** `Decided` (D-020)
- **Source:** #525, `www/js/modules/admin.js` (confirmRoleChange 'promote'), `owner-roles.js`, `firestore.rules` (profileRoleChangeOk).

### B-ACC-029 Take the owner role from another owner
- **Behavior:** Picking Manager or Member for another owner asks, in red: "{name} is an owner. They will lose full control (money, settings, people, deleting bills) and become {role}. Only an owner can make them owner again. Take away owner?" (**Take away owner**). The same save puts a notification in that person's bell (and phone): "{your name} changed your role to {role}" / "… ने आपकी भूमिका बदलकर … कर दी". A step down or a removal sends no notification.
- **Who:** owners.
- **Status:** `Decided` (D-020)
- **Source:** #525, #528, `www/js/modules/admin.js`, `www/js/firebase/repos/user-profiles.js` (changeUserRole notifyRole), `www/js/utils/notification-format.js` (role_change).

### B-ACC-030 Step down as owner
- **Behavior:** On your own row, **Edit role** → Manager or Member asks, in red: "You will stop being an owner and become {role}. You lose full control… Only another owner can make you owner again. Step down?"; the founder also reads that other owners can then change their role and should use "Make founder" first. After saving: "You are now {role}. The app will restart." and the app reloads after about 1.5 s in the new role.
- **Who:** owners, when another active owner exists.
- **Status:** `Decided` (D-020)
- **Source:** #525, #528, `www/js/modules/admin.js` (restartAfterStepDown).

### B-ACC-031 Never the last owner
- **Behavior:** Demoting, removing or stepping down is refused when no other active owner would remain: "There must always be at least one owner. Make someone else owner first." The app and the rules both refuse it. An owner can never remove themselves.
- **Who:** owners.
- **Status:** `Decided` (D-020)
- **Source:** #525, `www/js/utils/owner-roles.js` (roleChangeCheck, removalCheck), `firestore.rules` (teamOwnersOk).

### B-ACC-032 The founder is protected
- **Behavior:** The first owner (the earliest-created active owner, recorded once) carries the **Founder** tag. While they are an active owner, other owners see on their row only **Reset password** and "Only the founder can change their own role or remove themselves."; any attempt is refused with the same line. The founder can step down like any owner (only with another active owner) and then loses the protection.
- **Who:** owners.
- **Status:** `Decided` (D-020: "the first owner is protected")
- **Source:** #528, `www/js/utils/owner-roles.js` (isFounderLocked, pickFirstOwner), `admin.js`.

### B-ACC-033 Hand the founder on
- **Behavior:** Only the founder sees **Make founder** on another active owner's row. It asks, in red: "{name} becomes the founder: no other owner can take away their owner role or remove them. You will no longer have that protection, and only {name} can hand it on. Make founder?" and then "{name} is now the founder."
- **Who:** the founder.
- **Status:** `Decided` (D-020)
- **Source:** #528, `www/js/modules/admin.js` (handOverFirstOwner), `owner-roles.js` (canHandOverFirstOwner).

### B-ACC-034 Reset someone's password
- **Behavior:** **Reset password** asks "Send password reset email to: {email}" (title "Reset Password", **Send email**), then "Password reset email sent to {email}" or "Failed to send reset email: {reason}". Not offered for username/PIN accounts (no mailbox) or people without email ("This user has no email address"). A Google-only person has no password: Remove, then Restore.
- **Who:** owners.
- **Status:** `As built`
- **Source:** `www/js/services/user-admin.js` (resetPassword), docs/role-permissions.md "Lost phone".

### B-ACC-035 Remove from shop
- **Behavior:** **Remove from shop** asks, in red: "Remove "{name}" from the shop? They lose access to the shop's data straight away and can't sign in. Nothing they entered is deleted, and Restore brings them back." (for an owner: "… is an owner. Removing them takes away full control and all access straight away…"). The profile is kept as removed, their role and Rentals role are cleared, and an owner is taken off the owner list in the same save. Toast ""{name}" removed from the shop. They can no longer sign in." Their next sign-in is refused with "This account has been removed. Please contact the owner."
- **Who:** owners (never on themselves, the last owner or the protected founder).
- **Status:** `Decided` (#84)
- **Source:** `www/js/services/user-admin.js` (removeUser), `www/js/firebase/repos/user-profiles.js` (disableUserProfile).

### B-ACC-036 Removed and rejected, Restore
- **Behavior:** "Removed and rejected" lists those people with a **Removed** or **Rejected** tag and "They can't sign in or register again. Restore puts them back in Pending registrations, where you approve them with a role." **Restore** asks "Restore "{name}"? They move back to Pending registrations and get access only after you approve them." and shows ""{name}" is back in Pending registrations." The person then appears under Waiting to join.
- **Who:** owners.
- **Status:** `Decided` (#84)
- **Source:** `www/js/services/user-admin.js` (restoreUser), `admin.js` (renderRemovedUsers).

### B-ACC-037 Add a worker without email
- **Behavior:** **Add a worker without email** (folded) asks Name (max 80), Username ("3 to 30 small letters or numbers, no spaces"), PIN ("8 to 12 numbers") and Role (only **Member**, greyed: "A sign-in without email is always a Member."). **Create account** checks: "Enter the worker's name.", "Username: 3 to 30 small letters or numbers, no spaces.", "PIN: 8 to 12 numbers.", offline → "Making an account needs the internet." It makes the sign-in (the owner stays signed in) and approves it as Member at once: "{name} can now sign in with username {username} and the PIN." Taken username → "That username is taken. Choose another."; other failures "The account was not made ({code}). Try again." A forgotten PIN means removing the account and making a new one.
- **Who:** owners.
- **Status:** `Decided` (D-013 worker accounts are Member-only)
- **Source:** #516 (U-56), #520, `www/js/modules/admin.js` (addWorker), `www/js/utils/worker-accounts.js`.

### B-ACC-038 A username/PIN account is only ever a Member
- **Behavior:** For such an account the approve picker offers Member only, Edit role is not shown, and a role change to Manager or Owner is refused ("A sign-in without email can only be a Member."); the rules refuse any other role too.
- **Who:** owners.
- **Status:** `Decided` (D-013)
- **Source:** #520, `worker-accounts.js` (rolesFor), `firestore.rules` (workerRoleOk).

### B-ACC-039 People changes need the internet and are audited
- **Behavior:** Approve, reject, role change, remove, restore, area switches and worker accounts are saved only online (offline the save fails with its "check the internet" message). Each writes an audit entry (APPROVE_USER, REJECT_USER, CHANGE_USER_ROLE, REMOVE_USER, RESTORE_USER, CHANGE_ROLE_ACCESS).
- **Who:** owners.
- **Status:** `Decided` (#84 audit of people changes)
- **Source:** `www/js/firebase/repos/user-profiles.js` (updateUser: needsInternetError), `www/js/services/user-admin.js` (logUserAction).

### B-ACC-040 Owner told about people waiting to join
- **Behavior:** About 15 s after the first screen (online), the owner's phone counts waiting people once per session. With N > 0, Today's reminders start with "N people waiting to join" ("1 person waiting to join") and **Approve**, and the bell lists the same line with "Open Settings › Team to approve". Both open Settings › Team with the people shown.
- **Who:** owners.
- **Status:** `As built`
- **Source:** #516 (U-24), `www/js/main.js` (scheduleOwnerReminders), `www/js/modules/day.js`, `www/js/modules/notifications.js` (ownerItems), `www/js/utils/owner-alerts.js`.

## Aadhat and Rentals per person (D-086)

### B-ACC-041 The Aadhat and Rentals table
- **Behavior:** After **Show people**, Team shows "Aadhat and Rentals": one row per approved person (name, Founder tag, their Aadhat role) with an **Aadhat** and a **Rentals** switch, saved at once ("Saved for {name}."). Owners show fixed ✓ in both. A person without an Aadhat role shows "—" for Aadhat and only the Rentals switch. A person who never chose follows their role's defaults; the first change stores their own choice. Turning off the last of the two for a Manager or Member → "Keep Aadhat or Rentals on for each person." and the switch goes back. Rentals turned on gets their existing Rentals level, else the Aadhat role's level. Failure → "Not saved. Check the internet and try again."
- **Who:** owners.
- **Status:** `Decided` (D-086)
- **Source:** #660, `www/js/modules/roles-access.js` (renderPeople, setArea), `www/js/utils/role-access.js` (personAreas, rentRoleFor).

### B-ACC-042 Aadhat off for a person
- **Behavior:** With Aadhat off, the app reads no shop data, opens Rentals at start (when they have it), and the menu shows only Rentals and Settings. Any other page or link says "Aadhat is off for you." (आपके लिए आढ़त बंद है।) and opens Settings. Settings shows no Bottom bar and no Aadhat group. The rules also refuse their shop reads and new shop records.
- **Who:** Managers and Members with Aadhat off.
- **Status:** `Decided` (D-086)
- **Source:** #660, `www/js/ui/person-areas.js` (aadhatBlocks), `www/js/ui/navigation.js` (refusal), `www/js/main.js` (setupRealtimeListeners only when aadhatOn), `firestore.rules` (shopOn).

### B-ACC-043 Rentals off for a person
- **Behavior:** With Rentals off there is no Aadhat | Rentals switch, no Rentals pages and no Settings › Rentals; the rules refuse all rent records.
- **Who:** Managers and Members with Rentals off (default).
- **Status:** `Decided` (D-086)
- **Source:** #660, `www/js/ui/business-switcher.js` (init), `firestore.rules` (rentRoleOf).

## Settings › Team › Roles & access

### B-ACC-044 Roles & access card
- **Behavior:** **Roles & access** (भूमिका और अनुमति), owner only, "Choose what managers and members may see and do. The owner always sees everything." Top to bottom: an **Area** table (Aadhat, Rentals) with "Defaults for new people. Each person's own choice: People above."; the heading "Aadhat: pages and numbers"; **Rates they can see ›** (folded, B-ACC-049); one table of every page grouped Daily / Money / Manage / Setup, then "Numbers and sections"; a table with "Settings" and "Days"; **About** (folded help); **Save for everyone**. Each table has columns Owner | Manager | Member; the Owner column is always ✓ ("Yes").
- **Who:** owners.
- **Status:** `Decided` (D-079 one table; D-086 areas first)
- **Source:** #650, #658, #660, `www/js/modules/roles-access.js` (render).

### B-ACC-045 Area defaults per role
- **Behavior:** **Aadhat** is on and **Rentals** off by default for both Manager and Member. They are the defaults for new people (approve form, B-ACC-024) and for people who never chose their own. Saving with both off for a role → "Keep Aadhat or Rentals on for each role." and nothing is saved.
- **Who:** owners.
- **Status:** `Decided` (D-086)
- **Source:** #660, `www/js/utils/role-access.js` (ROLE_ACCESS_DEFAULTS), `roles-access.js` (saveForm).

### B-ACC-046 Page switches and their defaults
- **Behavior:** Pages with a switch (Manager / Member default): Dues on/on, Wholesale on/off, Expenses on/on, Stock on/on, Ask on/on, Money on/off, Insights on/off, Statements on/off, **Crew** off/off, Recurring bills on/on. Billing, Today, History, Items & rates and Settings are always ✓. A page switched off disappears from More and the bar and is refused if opened (B-ACC-058). Members' narrow defaults apply to shops that never saved Roles & access; saved choices are kept.
- **Who:** owners set; Managers and Members are affected.
- **Status:** `Decided` (D-079 page switches; D-012 narrow Member defaults; D-086 Crew)
- **Source:** #650, #660, `www/js/utils/page-registry.js` (PAGES), `role-access.js` (ROLE_ACCESS_DEFAULTS).

### B-ACC-047 Pages fixed by role, shown locked
- **Behavior:** Anomalies, App health and Diagnostics: Manager ✓, Member "—"; Admin: "—" for both. They have no switch. (Insights' item page rate chart and Money › Labour are also owner/manager only.)
- **Who:** owners see the table; the rule applies to everyone.
- **Status:** `Decided` (D-079)
- **Source:** #650, `page-registry.js` (roles, SECTION_ROLES), `roles-access.js` (pageCells).

### B-ACC-048 Numbers and sections switches
- **Behavior:** (Manager / Member default) "See everyone's personal expenses" off/off; "Add own personal expenses" on/on; "Profit and average cost" on/off; "Stock ₹ value" on/off; "Past cash days" on/off; "Pick names from phone contacts" on/on. A section off is hidden wherever it appears (B-ACC-061). The About text adds: personal totals still count in the cash drawer and month summaries.
- **Who:** owners set.
- **Status:** `Decided` (D-012 Member defaults; D-068 Add own personal expenses; #98 personal expenses off unless chosen)
- **Source:** `www/js/utils/role-access.js` (SECTION_PERMISSIONS, ROLE_ACCESS_DEFAULTS, normalizeRoleAccess: PERSONAL_CHOSEN).

### B-ACC-049 Rates they can see
- **Behavior:** Folded row **Rates they can see ›** (कौन-से रेट दिखें) whose summary names each role's kinds now, e.g. "Manager: Purchase · Retail · Wholesale; Member: Retail" ("No" when none). Inside: Purchase (खरीद), Retail (खुदरा), Wholesale (थोक) per role. Defaults: Manager all three; Member Retail only.
- **Who:** owners set.
- **Status:** `Decided` (D-079)
- **Source:** #650, #658, `roles-access.js` (render: rates, ratesNow), `role-access.js` (RATE_PERMISSIONS).

### B-ACC-050 Purchase rates off takes profit and stock value with it
- **Behavior:** Turning **Purchase** off for a role turns "Profit and average cost" and "Stock ₹ value" off and greys them out; turning it on again lets them be chosen. Saved and applied the same way (a role without Purchase never sees profit or stock ₹ value).
- **Who:** owners.
- **Status:** `Decided` (D-079)
- **Source:** `roles-access.js` (syncCost), `role-access.js` (normalizeRoleAccess COST_PERMISSIONS).

### B-ACC-051 What a hidden rate kind hides
- **Behavior:** A kind a role can't see is not shown or editable in Items & rates (column, edit sheet, rate history; Excel export/import refused while any kind is hidden: "Not allowed: some rates are hidden for your role."), item pages, rate charts and their callouts, Statements rate columns and CSV, and Anomalies' bill checks of that kind. Without Purchase, margins, below-cost marks, average cost, profit and stock ₹ value go too. Bill totals stay visible. This hiding is in the app only (anyone with technical skill could read the data).
- **Who:** Managers and Members.
- **Status:** `Decided` (D-079)
- **Source:** #650, `www/js/ui/rate-access.js` (seesRates), docs/role-permissions.md "Rates they can see".

### B-ACC-052 Billing keeps every kind until the owner changes that kind
- **Behavior:** Billing's quick rates, usual rate and rate check, and bills (History rate and line amount columns, Reprint, Print again, Share) keep showing a kind's rates to a role until the owner changes that kind's switch for that role and saves; from then on they follow the switch. (Members always saw purchase rates on Billing to make purchase bills.)
- **Who:** Managers and Members.
- **Status:** `Decided` (D-079)
- **Source:** `role-access.js` (billingSeesRateKind, chosenKey), `roles-access.js` (saveForm sets …RatesChosen).

### B-ACC-053 Change Aadhat settings (managers)
- **Behavior:** Row "Change Aadhat settings (labour, bill checks, business name)" under "Settings": Manager off by default, Member always "—". On, a manager edits Settings › Aadhat, Ignore differences and the printed bill; never Roles & access, the bottom-bar shop default, Photo of weights or Ask.
- **Who:** owners set; managers affected.
- **Status:** `Decided` (#84 permission list)
- **Source:** `role-access.js` (SETTINGS_PERMISSIONS; normalizeRoleAccess forces it off for Members), `firestore.rules` (managerShopSettingsOk).

### B-ACC-054 Days: History days back and Edit/delete days
- **Behavior:** Number boxes per role: "History days back (0 = all)" (0–3650, default 0) and "Edit/delete bills for (days)" (0–30, default 2; 0 = never). Blank or bad values fall back to the default; decimals are cut to whole days; out-of-range values are clamped.
- **Who:** owners set.
- **Status:** `Decided` (#87 two-day edit window; #84)
- **Source:** `role-access.js` (wholeDays, MAX_EDIT_DAYS, MAX_HISTORY_DAYS).

### B-ACC-055 Save for everyone
- **Behavior:** **Save for everyone** applies at once on the owner's phone (menus, pages, people's areas) and saves for the shop: "Roles & access saved for everyone". Other phones pick it up the next time the app starts (no live update). Offline → "This change needs the internet. Connect and try again."; changed on another phone meanwhile → "Changed on another phone meanwhile, so nothing was saved…" and the screen shows the stored values again; other failures → "Roles & access not saved for everyone — check the internet and try again". Changed values are written to the audit log. Anyone else trying → "Only the owner can change roles & access".
- **Who:** owners.
- **Status:** `As built`
- **Source:** `roles-access.js` (saveForm), `www/js/utils/write-conflict.js`, docs/role-permissions.md "Caching".

### B-ACC-056 Roles & access works offline from the last known values
- **Behavior:** Each phone keeps the last Roles & access it saw, so pages and sections are hidden correctly from the first screen and offline. A phone that never read it uses the defaults. A person without their own Aadhat choice waits up to 1.5 s for the shop settings before shop data is loaded.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `roles-access.js` (applyShared), `www/js/main.js` (initializeUserData).

### B-ACC-057 Withdrawals follow Money, Statements or Insights
- **Behavior:** A Manager or Member's phone loads withdrawals only while Money, Statements or Insights is on for their role (the rules allow nothing else). Turning one on for Members shows withdrawals from their next app start.
- **Who:** Managers and Members.
- **Status:** `Decided` (#64 rules on withdrawals)
- **Source:** `role-access.js` (canReadWithdrawals), `firestore.rules` (canReadRecord withdrawals).

## Page access in the app

### B-ACC-058 Opening a page the role may not open
- **Behavior:** From any way in (menu, link, notification, keyboard shortcut, Back history), a page switched off for the role shows "This page is turned off for your role. Ask the owner." and opens Billing; a page fixed to owners/managers shows "This page is only for the owner or manager. Showing Today." and opens Today; a refused part of a page shows "This part of the page is turned off for your role. Showing the rest of the page." and opens the page itself.
- **Who:** Managers and Members.
- **Status:** `Decided` (#84 / F23)
- **Source:** `www/js/ui/navigation.js` (refusal, refusedTabFallback, refusedMessage).

### B-ACC-059 Insights item page and the old Reports switch
- **Behavior:** An Insights item page holds the rate chart, which is owner/manager only. A Manager with Statements on but Insights off still sees Insights in the menu and can open item pages (the old Reports switch kept that). Members never open the item page's rate chart.
- **Who:** Managers and Members.
- **Status:** `Decided` (D-052, D-079)
- **Source:** `role-access.js` (SECTION_TABS, SECTION_ALSO_ALLOWED, canOpenPage, canOpenSection).

### B-ACC-060 Old page links still open
- **Behavior:** Old routes open their new place with the same rule: Finance → Money, Reports → Statements, Analytics → Insights, Items → Items & rates, Cash → Today › Cash, Chat → Ask, Rate trends / Product traffic / Seasons → Insights item page (or Items), Settings' old "common" → the list, "roles" → Team, "aadhat" and Admin › Configure → Settings › Aadhat.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `www/js/ui/navigation.js` (ROUTES, resolveRoute).

### B-ACC-061 Numbers and sections hidden by switch
- **Behavior:** Parts marked with a permission (profit, stock value, personal expenses, past cash days, contacts buttons, rate kinds) are hidden on every page, also on rows drawn later, as soon as the role's access is known. Lists follow too: Expenses has no Personal tab without "See everyone's personal expenses"; Stock › Not selling needs profit and stock value; Cash history without "Past cash days" lists only today and days still waiting for a count; History drops bills older than "History days back".
- **Who:** Managers and Members.
- **Status:** `Decided` (#84)
- **Source:** `www/js/auth/authentication.js` (applyRoleBasedRestrictions: no-perm-* classes), `role-access.js` (hiddenPermissionClasses, historyCutoff), docs/role-permissions.md "How the client applies it".

### B-ACC-062 Owner-only and manager-only buttons
- **Behavior:** Buttons marked owner-only are greyed for others with the tooltip "Only owners can perform this action"; export buttons marked for managers are greyed for Members with "Only managers and owners can export data".
- **Who:** Managers and Members.
- **Status:** `As built`
- **Source:** `authentication.js` (applyRoleBasedRestrictions: data-requires-owner, data-requires-manager).

## Who may change records

### B-ACC-063 Bill edit window
- **Behavior:** The owner edits any bill at any time. A Manager edits any bill and a Member only their own, for the role's edit days counted from the bill's first save on the server (not the phone's clock). After that: "Bills can be changed or deleted only for {days} days after saving. Ask the owner." Bills saved before the window existed (no server time) only the owner edits. A deleted bill never changes again. Recording a payment, clearing or writing off a due is never limited.
- **Who:** everyone; the rules enforce the same.
- **Status:** `Decided` (#87 "non-owner users may edit or delete a bill for 2 days"; D-017)
- **Source:** `role-access.js` (canEditBillWith, withinBillEditWindow), `firestore.rules` (withinBillWindowFor).

### B-ACC-064 Who may delete a bill
- **Behavior:** **Delete** (हटाएँ; the soft delete, once "Void") is the owner's on any bill, and anyone else's only on their own bill inside the edit window (a Manager edits any bill but deletes only their own). A bill with payments recorded after it was saved can't be deleted by anyone. **Delete permanently** is the owner's alone and only on a deleted bill.
- **Who:** everyone.
- **Status:** `Decided` (#75, D-017, D-082)
- **Source:** `role-access.js` (canVoidBillWith, canDeleteBillWith), docs/role-permissions.md "Void and edit records".

### B-ACC-065 Who may delete an expense
- **Behavior:** The owner deletes any expense. A Manager deletes any expense and a Member only their own, within the role's edit days from when it was saved. A crew pay (salary) expense only the owner deletes. A deleted expense never changes again.
- **Who:** everyone.
- **Status:** `Decided` (#99; D-086 for salary expenses)
- **Source:** `role-access.js` (canVoidExpenseWith), `firestore.rules` (expenseVoidOk).

### B-ACC-066 Who may archive items
- **Behavior:** Owners and Managers archive and unarchive items; nobody deletes an item from the app. Members can't.
- **Who:** owners, managers.
- **Status:** `Decided` (#123)
- **Source:** `www/js/utils/record-permissions.js` (canArchiveItem).

### B-ACC-067 How far back a new record may be dated
- **Behavior:** The role's edit days also limit back-dating: a new bill may be dated at most that many days back (the owner back to the 1st of last month); a new expense with 2 days may be today, yesterday or the day before, 0 = today only. A back-dated bill takes no cash from anyone but the owner (online or due only).
- **Who:** Managers and Members (owner as noted).
- **Status:** `Decided` (#147, #118)
- **Source:** docs/role-permissions.md (editDays), `www/js/utils/bill-date.js`, `www/js/utils/expense-entry.js`.

### B-ACC-068 Crew switch
See B-APP-002 to B-APP-004.

## Start page and Back

### B-ACC-069 Start page per role
- **Behavior:** After sign-in and every app open: the owner opens on **Today**; Managers, Members and anyone else on **Billing**. If the role may not open its page, the first it may of Billing, Today, History, Dues, Settings. A person with Aadhat off opens on Settings (and Rentals opens by itself, B-ACC-080).
- **Who:** everyone.
- **Status:** `As built`
- **Source:** #507, `www/js/utils/start-page.js` (ROLE_START_PAGES, START_FALLBACKS, chooseStartPage), `www/js/main.js`.

### B-ACC-070 Launch links win
- **Behavior:** A home-screen shortcut (`?shortcut=sale|purchase|history`) or a `#route` link (e.g. `#history`, `#settings-printing`, `#money-cash`) opens that page instead; the link is then removed from the address. An unknown hash is ignored. A link the role may not open shows the refusal (B-ACC-058). Rentals never opens from a link.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** #151, `www/js/main.js` (takeLaunchLink), `start-page.js` (routeFromHash).

### B-ACC-071 Reload keeps the page; a new launch doesn't
- **Behavior:** Reloading the same browser tab reopens the page it showed (a bill being typed stays on Billing); a new launch (new tab, home-screen icon, app restarted) opens the role's start page. Signing out forgets the page, so the next person starts on their own start page. A bill left unsaved is never lost either way (auto-save banner on Billing).
- **Who:** everyone with an Aadhat role.
- **Status:** `As built`
- **Source:** `start-page.js`, `www/js/ui/navigation.js` (restoredRoute, forgetRoute).

### B-ACC-072 Back button
- **Behavior:** The phone's Back first closes an open menu, ⋯ list, the bell panel or the top dialog; otherwise it goes to the previous page; a Settings group goes back to the Settings list. On the role's start page, a bill with lines asks "Leave the app?" "This bill is not saved yet. It stays on this phone, and you can finish it when you open the app again." (**Leave**); otherwise the first Back says "Press Back again to close the app" and a second Back within 2 s minimises the app. For the owner, Back from Billing returns to Today.
- **Who:** everyone (Android app; Back gesture in browsers).
- **Status:** `As built`
- **Source:** #502, #520, `navigation.js` (handleBackButton, leaveApp, handlePopState, BACK_AGAIN_MS).

## App shell

### B-ACC-073 App bar
- **Behavior:** The top bar shows the open page's name (e.g. "Items & rates", "Dues"; the app name when the page has none), on Today also the weekday date (and on a computer a refresh button), the sync pill, Billing's printer button (Android app, Billing / Wholesale), the Ask button (roles that may open Ask) and the bell. On a phone the menu button shows only in Rentals.
- **Who:** everyone signed in.
- **Status:** `As built`
- **Source:** `www/templates/navigation.html` (#appBar), `www/js/ui/bottom-nav.js` (pageTitleKey, setTitle), `www/js/ui/ask-shortcut.js`.

### B-ACC-074 Bottom bar default
- **Behavior:** On a phone the bar is **Billing · Today · History · Items · More** (बिलिंग · आज · इतिहास · आइटम · बाकी सब) unless the person or shop chose another (B-ACC-083). **More** is always last and opens the menu sheet; with a page open that is not on the bar, More is marked. Dues is the first page in More. The bar is not drawn at 1024 px wide or more (the sidebar replaces it).
- **Who:** everyone with Aadhat.
- **Status:** `Decided` (D-060; D-011 "Dues")
- **Source:** #636, `www/js/utils/nav-bar.js` (DEFAULT_BAR), `www/js/ui/bottom-nav.js` (markActive).

### B-ACC-075 Bar hides while typing on a phone
- **Behavior:** On a touch screen the bar hides while the on-screen keyboard is up for a text field, and comes back just after the field loses focus. With a mouse (desktop browser) it never hides.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** e507fc83, `bottom-nav.js` (trackTyping).

### B-ACC-076 More menu (phone sheet, desktop sidebar)
- **Behavior:** The menu head shows the Bahi mark, the shop's business name (hidden when none), the person's name and their role ("Owner", "Manager", "Member"; a Rentals-only person their Rentals role), and the Aadhat | Rentals switch (B-ACC-080). Pages are grouped **Daily**, **Money**, **Manage**, with **Settings** last. On a phone the menu is a bottom sheet that leaves out the pages already on the bar (a group heading goes when nothing else in it is left); it closes on a tap outside, Esc, a swipe down from its top or a pick. On a computer it is the sidebar, listing the bar's pages first in the bar's order.
- **Who:** everyone.
- **Status:** `Decided` (D-079 headings; D-080 sidebar order)
- **Source:** `www/templates/navigation.html` (#sideNav), `navigation.js` (setMenuOpen, initMenuDismiss), `www/js/ui/nav-bar.js` (orderMenu), `www/css/navigation.css`.

### B-ACC-077 More menu contents per role
- **Behavior:** Order: Daily — Billing, Today, History, Items & rates, Dues, Wholesale, Expenses, Stock, Ask; Money — Money, Insights, Statements, Crew, Recurring bills; Manage — Anomalies, App health, Admin, Diagnostics; Settings. Each page shows only if the person may open it. With defaults: **Owner** every page; **Manager** everything except Crew and Admin; **Member** Daily without Wholesale, Money with only Recurring bills, no Manage. A group heading shows whenever at least one of its pages is left.
- **Who:** everyone.
- **Status:** `Decided` (D-079, D-060)
- **Source:** #650, `page-registry.js` (PAGES, PAGE_GROUPS), `authentication.js` (applyRoleBasedRestrictions), `page-registry.test.js`.

### B-ACC-078 Pull to refresh
- **Behavior:** On a phone, pulling down from the top of Today, History, Dues or Stock shows "Pull to refresh" / "Release to refresh"; releasing after 70 px reloads that page's data only (filters, forms and the bill being typed stay) and shows "Updated". Other pages don't pull.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** #142, `bottom-nav.js` (PULL_REFRESH_PX, refreshPage), `www/js/main.js` (refreshers).

### B-ACC-079 Swipe between pages
- **Behavior:** Settings › Appearance › "Swipe left or right to change page" (off by default, saved on this phone). On, a sideways swipe of at least 80 px (mostly sideways) moves to the next or previous bar page in the bar's order. Swipes starting in a field, a sideways-scrolling table, or with the menu or bell open don't count.
- **Who:** everyone, per phone.
- **Status:** `As built`
- **Source:** #142, `bottom-nav.js` (swipeTarget, setSwipe).

### B-ACC-080 Aadhat | Rentals switch
- **Behavior:** The switch shows at the top of the menu only for a person with both Aadhat and Rentals. The app always starts on Aadhat (Rentals is loaded only when opened). **Rentals** opens This month; **Aadhat** opens Billing. A person with only Rentals sees no switch and Rentals opens by itself. If Rentals can't load: "Could not open Rentals. Check the internet and try again." Signing out returns to Aadhat.
- **Who:** people with a Rentals role (owners always).
- **Status:** `Decided` (D-086 one area: no switch)
- **Source:** #149, #660, `www/js/ui/business-switcher.js`.

### B-ACC-081 ⋯ menus
- **Behavior:** A ⋯ button opens its list under it (above it when there is no room, never under the phone's bar, kept inside the window). A pick, a tap elsewhere, Esc (focus back to ⋯) or tabbing out closes it; Up / Down move between the picks.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `www/js/ui/menus.js`.

### B-ACC-082 A page that fails to load
- **Behavior:** Pages are fetched on first visit. If one can't be fetched, the current page stays and "This page could not be opened. Check the internet and try again." shows. A slow page that arrives after the person went elsewhere (or signed out) is not shown.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** #66, `navigation.js` (afterPageLoad).

## Settings › Bottom bar (D-080)

### B-ACC-083 Bottom bar list
- **Behavior:** Settings › **Bottom bar** (नीचे की पट्टी) lists the bar's pages, each with a drag handle, ▲, ▼ and ✕, then a fixed **More** row ("Always last"). Drag a row by its handle (finger or mouse) or use ▲▼ (or Arrow up / down on the handle). ✕ removes a page; the last one can't be removed. Changes show on the bar at once.
- **Who:** anyone with Aadhat on.
- **Status:** `Decided` (D-080)
- **Source:** #649, `www/js/ui/nav-bar.js` (render, move, remove, bindDrag).

### B-ACC-084 Add page
- **Behavior:** **Add page** (disabled when 4 pages are on the bar or nothing is left) opens a sheet of the pages the person may open that are not on the bar, in menu order (Daily, Money and Manage pages; never Rentals or Settings). A pick adds it at the end.
- **Who:** anyone with Aadhat on.
- **Status:** `Decided` (D-080)
- **Source:** #649, `nav-bar.js` (openPicker, add), `www/js/utils/nav-bar.js` (addablePages, NAV_PAGES).

### B-ACC-085 Saved for the person
- **Behavior:** The bar is saved on the person's profile about 0.7 s after the last change (so ▲▼▲ is one save) and follows them to any phone. A failed save → "Bottom bar not saved. Try again."
- **Who:** anyone with Aadhat on.
- **Status:** `Decided` (D-080)
- **Source:** #649, `nav-bar.js` (use, persist, SAVE_DELAY_MS), `firestore.rules` (canUpdateProfile navBar).

### B-ACC-086 Reset to default
- **Behavior:** **Reset to default** removes the person's own bar: they get the shop default, else Billing · Today · History · Items. Toast "Bottom bar is back to the default".
- **Who:** anyone with Aadhat on.
- **Status:** `Decided` (D-080)
- **Source:** `nav-bar.js` (reset).

### B-ACC-087 Set as shop default
- **Behavior:** Owners also see **Set as shop default** (सबके लिए डिफ़ॉल्ट बनाएँ): the list shown becomes the bar of everyone who has not chosen their own ("Saved as the default for everyone").
- **Who:** owners.
- **Status:** `Decided` (D-080)
- **Source:** `nav-bar.js` (setShopDefault), `firestore.rules` (settings/app.navBar owner only).

### B-ACC-088 Pages no longer allowed leave the bar
- **Behavior:** A page the person may no longer open (role or Roles & access) is left out of their bar and its slot is filled from the shop default, then Billing · Today · History · Items, then the menu order. The person's stored choice is unchanged. Alt+1…9 keep their pages.
- **Who:** everyone.
- **Status:** `Decided` (D-080)
- **Source:** `www/js/utils/nav-bar.js` (resolveNavBar).

## Keyboard shortcuts (computer)

### B-ACC-089 Shortcuts work only on a wide screen
- **Behavior:** Shortcuts work only at 1024 px wide or more. Alt+1…9 open, in order: Billing, Today, History, Items & rates, Dues, Wholesale, Expenses, Stock, Money (also while typing in a field, not behind a dialog). A page the role may not open is refused as usual.
- **Who:** everyone.
- **Status:** `As built` (D-060 gives the same order for Alt+1…8 but lists Ask for Alt+9; the app opens Money)
- **Source:** `www/js/utils/keyboard-shortcuts.js` (TAB_SHORTCUTS, resolveShortcut).

### B-ACC-090 Ctrl+S, Ctrl+P, /, ?, Esc
- **Behavior:** Ctrl+S saves and Ctrl+P saves and prints the bill being typed (Billing, or Wholesale's entry form; not behind a dialog, not on key repeat). "/" focuses the page's search box; "?" opens and closes "Keyboard shortcuts"; Esc closes the help, else the top dialog (as its Cancel). "/" and "?" don't act while typing.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `keyboard-shortcuts.js` (resolveShortcut, perform).

### B-ACC-091 Shortcut hints in the sidebar
- **Behavior:** Each shortcut page's sidebar link shows "Alt N"; a **Shortcuts** link with "?" at the bottom opens the list. In the narrow icon sidebar (1024–1279 px) each link's name (and keys) is its tooltip.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `keyboard-shortcuts.js` (decorateSidebar, addSidebarLink).

## Settings: main list

### B-ACC-092 Settings main list
- **Behavior:** Settings opens on a short list: **Language**, **Account**, **Lock this phone** (owners and managers), then one row per group with a short hint: Appearance, Bottom bar (Aadhat on), Notifications ("This phone, updates from others, reminders"), Updates ("Version, what's new, latest app"), Printing & receipts, Billing tools, Aadhat (owners and managers with Aadhat on), Rentals (anyone with a Rentals role), Team (owners), Help & about ("Install, about, usage"). Notifications and Updates show for everyone. Rows a person may not open are not shown. Card help sits behind ⓘ; Account's actions behind ⋯.
- **Who:** everyone.
- **Status:** `Decided` (D-078 one-line rows, help behind ⓘ; D-088 / #663 Notifications and Updates as their own rows)
- **Source:** #663, `www/templates/settings.html` (#settingsHome), `www/js/utils/settings-sections.js` (settingsView, SETTINGS_GROUPS), `settings-sections.test.js`.

### B-ACC-093 Opening a group and Back
- **Behavior:** A row opens its group on its own page with a ‹ Back; Back (or the phone's back) returns to the list with focus on that row. A link to a group the person may not see shows the list. Leaving Appearance cancels a theme preview. Rentals settings load only when that group opens.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `www/js/modules/settings.js` (open, openGroup, back, showGroup), `navigation.js` (ROUTES settings-*).

### B-ACC-130 Old links to Notifications and App updates
- **Behavior:** A link to the old Help & about › Notifications (`#settings-notify`) opens Settings › Notifications, and one to Help & about › App updates (`#settings-app-updates`) opens Settings › Updates, each with ‹ Back to the list.
- **Who:** everyone.
- **Status:** `Decided` (D-088 / #663)
- **Source:** #663, `navigation.js` (ROUTES settings-notify, settings-app-updates), `settings-sections.js` (groupOf), `settings-sections.test.js`.

## Language

### B-ACC-094 App language
- **Behavior:** Settings › **Language** (भाषा): **English** or **हिंदी**. English is the default. The change applies at once (no reload) and is saved on the person's profile ("Saved for you, on any phone you sign in to."); this phone's choice stays the fallback. At sign-in, the profile's language is applied if it differs. The sign-in card's English | हिंदी links change only this phone.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** #143, #516 (U-86), `www/js/i18n/index.js` (DEFAULT_LANG), `www/js/main.js` (i18n.choose, saveOwnLang), `firestore.rules` (own `lang`).

### B-ACC-095 Item names follow the language
- **Behavior:** Item names show in Hindi with Hindi and in English with English, until the person changes Appearance › "Show item names in Hindi"; from then that switch decides on this phone. Printed bills use Hindi names per the bill language (D-064).
- **Who:** everyone, per phone.
- **Status:** `As built`
- **Source:** `www/js/modules/settings.js` (syncItemNamesWithLanguage, ITEM_NAMES_FOLLOW_LANG_KEY).

## Account

### B-ACC-096 Your name and email
- **Behavior:** Account shows "Your name" (max 80; spaces collapsed) with **Save**, and the sign-in email (a worker's made-up email for username accounts). Empty → "Enter your name". Saved → "✓ Name saved" and the menu head updates; offline or failed → "Name not saved — check the internet and try again". Only the person's own name changes; email and role can't.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `settings.js` (saveName), `firestore.rules` (canUpdateProfile).

### B-ACC-097 Change password
- **Behavior:** Account ⋯ › **Change password** ("We email you a link to set a new password.") asks "Send password reset email to: {email}" (**Send email**), then "Password reset email sent to {email}" or "Failed to send reset email: {reason}".
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `settings.js` (changePassword).

### B-ACC-098 Log out
- **Behavior:** Account ⋯ › **Log out**. With nothing waiting to be sent: "Log out on this phone?" (title "Log out?", **Log out**). With changes not sent: "N changes not sent yet" (or "Some changes are not sent yet"), "Connect to the internet and wait until they are sent. If you log out now, they stay on this phone and are sent only when you sign in on this phone again." with **Cancel**, **Log out anyway**, **Wait and sync**. Wait and sync: offline → "No internet. Turn on the internet, then tap Wait and sync again."; else "Sending… keep the internet on" for up to 60 s, then "Everything is sent" and logs out, or "Still not sent. Check the internet and try again." and asks again. Log out anyway asks once more in red ("The unsent changes stay on this phone. The owner won't see them until you sign in here again. Log out anyway?") and is written to the audit log. Done: "Logged out successfully".
- **Who:** everyone.
- **Status:** `As built`
- **Source:** #508 (U-03), `authentication.js` (confirmLogoutWithUnsent, handleLogout, LOGOUT_SYNC_WAIT_MS).

### B-ACC-099 Switch user
- **Behavior:** Account ⋯ › **Switch user** (व्यक्ति बदलें) runs the same unsent-changes check; with none it asks "Sign out so someone else can sign in on this phone?" (**Switch user**). After sign-out the Log in tab shows with both fields empty and the email field focused: "Signed out. The next person can sign in now."
- **Who:** everyone.
- **Status:** `As built`
- **Source:** #516 (U-86), `authentication.js` (handleLogout switching), `auth-gate.test.js`.

### B-ACC-100 What sign-out clears
- **Behavior:** Sign-out stops the live data, the bell and phone reminders, forgets this phone's push token for the person, removes the lock screen and its state, returns the switch to Aadhat, forgets the last page and shows the sign-in card. Data not yet sent stays queued under that login.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `www/js/main.js` (onAuthStateChanged signed-out branch), `authentication.js` (handleLogout).

## Lock this phone

### B-ACC-101 Who and default
- **Behavior:** **Lock this phone** (यह फ़ोन लॉक करें) shows "Lock: Off" until set up, else "Lock: On, after N min without use", with **Set up** / **Change** and **Turn off**. It is per person on this phone; nothing goes to the server.
- **Who:** owners and managers.
- **Status:** `As built`
- **Source:** #516 (U-55), `www/js/ui/app-lock.js` (canUseAppLock, renderSettings).

### B-ACC-102 Set up the lock
- **Behavior:** **Set up** asks for a "New PIN", "PIN again" and "Lock after" (2, 5, 10 or 30 min without use; 5 preselected), with the hint "Choose a PIN of 4 to 6 numbers. It is kept only on this phone. If you forget it, log out and sign in again." A PIN not 4–6 digits → "The PIN is 4 to 6 numbers."; different → "The two PINs are not the same."; storage full → the storage message. Saved → "Phone lock is on". The PIN is kept only as a salted hash.
- **Who:** owners and managers.
- **Status:** `As built`
- **Source:** `app-lock.js` (setup, LOCK_MINUTES, PIN_RE, hashPin).

### B-ACC-103 When the phone locks
- **Behavior:** After the chosen minutes with no tap or key (checked every 30 s and whenever the app comes back to the front), the app is covered by "Phone locked" "{name}, type your PIN to open the app." with a PIN box, **Open** and "Forgot PIN? Log out". Killing and reopening the app doesn't skip it: a phone left locked or idle past the time opens locked.
- **Who:** owners and managers with the lock on.
- **Status:** `As built`
- **Source:** `app-lock.js` (start, check, lock, APP_LOCK_STATE_KEY).

### B-ACC-104 Wrong PIN and forgotten PIN
- **Behavior:** A wrong PIN says "Wrong PIN." After 5 wrong tries the next try waits 30 s ("Too many wrong tries. Try again in N s."). "Forgot PIN? Log out" starts the normal Log out (B-ACC-098); the lock setting stays on this phone for that person.
- **Who:** owners and managers.
- **Status:** `As built`
- **Source:** `app-lock.js` (unlock, WAIT_AFTER_TRIES, TRIES_WAIT_MS).

### B-ACC-105 Turn the lock off
- **Behavior:** **Turn off** asks for the PIN; wrong → "Wrong PIN."; right → "Phone lock is off".
- **Who:** owners and managers.
- **Status:** `As built`
- **Source:** `app-lock.js` (turnOff).

### B-ACC-106 Hidden from recent apps
- **Behavior:** While the lock is on, the Android app hides its screen from the recent-apps preview and screenshots. It ends on sign-out or Turn off.
- **Who:** owners and managers, Android app.
- **Status:** `As built`
- **Source:** #520, `app-lock.js` (setSecureWindow).

### B-ACC-107 Lock offered once on Today
- **Behavior:** Today's reminders show the owner "Lock this phone when not in use?" "Others at the counter can't open Money, cash or salaries after a few minutes." with **Set up** and **No, thanks**, until the lock is set up or dismissed on this phone.
- **Who:** owners.
- **Status:** `As built`
- **Source:** #516 (U-55), `www/js/utils/first-run.js` (appLockOfferDue), `www/js/modules/day.js`.

## Appearance

### B-ACC-108 Light, Dark or System
- **Behavior:** Settings › Appearance › **Light**, **Dark**, **System** ("System follows this device's light or dark setting. Saved on this device."). Toast "Appearance: {name}". A new device starts on System; a phone that used the app before the theme choice existed keeps Light (or Dark if it had dark mode on). The saved look is applied before the first paint (no flash).
- **Who:** everyone, per device.
- **Status:** `As built`
- **Source:** `www/js/ui/theme.js` (storedChoice, apply), `www/js/ui/themes.js` (DEFAULT_APPEARANCE), `www/index.html` (#themeBoot).

### B-ACC-109 Theme gallery
- **Behavior:** **Theme** shows cards, each a small Billing (Purchase | Retail sale, two "Mustard" lines, total ₹5,491.75, Save) in its own look. Everyone sees **Modern Minimal** (the default) and **High contrast** ("For bright sun…"), plus the theme in use; owners also get **More looks**: Vintage, Classic, Nordic, Glass, Material, Fluent, Nature, Premium, Aadhat, Mist, Calm, Dark, Midnight, Cyberpunk, Navy (D-105). Dark, Midnight, Cyberpunk and Navy carry "Always dark".
- **Who:** everyone; More looks owners only.
- **Status:** `As built`
- **Source:** #513 (U-83), #521, `settings.js` (renderThemeGallery, BASIC_THEMES), `themes.js` (THEMES).

### B-ACC-110 Preview, Apply, Cancel
- **Behavior:** Tapping a card previews it across the app with a bar "Previewing {name} · not saved yet" and **Cancel** / **Apply**; on a computer a "Live preview · {name}" pane beside the gallery has its own Cancel / Apply. **Apply** saves it on this device ("Theme: {name}"). Cancel, tapping the saved theme, or leaving Appearance ends the preview. A dark theme with Light chosen shows "{name} is a dark theme: Light applies to light themes."
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `settings.js` (previewTheme, applyThemePreview, cancelThemePreview, syncTheme), `theme.js` (preview, cancelPreview).

### B-ACC-111 Reset to default
- **Behavior:** **Reset to default** sets Modern Minimal and System: "Theme and appearance are back to the default". Printed bills look the same in every theme.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `settings.js` (resetTheme).

## Settings › Printing & receipts

### B-ACC-112 Printer per phone, printed bill for everyone
- **Behavior:** The Bluetooth printer (switch "Enable Bluetooth printer", status, saved and found printers, Scan, Test print, Disconnect, Check the printer) and the paper width stay on each phone. The switch is on by default on every phone (an off chosen on the phone is kept), so the printer controls show at once; Bluetooth is asked only when scanning or printing (B-BILL-119). **Printed bill** (bottom line max 80, bill QR code, Bill language — Mixed (like old app) by default, English, Hindi — Print darkness Light / Normal / Dark, logo, Preview the bill) is the same on every phone, except "Print app logo when no shop logo" (on by default), which stays on each phone and anyone may switch (D-124); only the owner, or a manager allowed in Roles & access, changes the rest; others see it greyed with "Only the owner, or a manager allowed in Roles & access, can change these." Until the shop saves its own, a phone with older local choices offers them once to the owner or an allowed manager: "Use this phone's choices for all phones". Printing details: docs/printing.md.
- **Who:** everyone; editing as stated.
- **Status:** `Decided` (D-064 Mixed default; #107 shared printed bill; D-088 / #663 printer switch on by default)
- **Source:** #663, `www/templates/settings.html` (#printerPanel, #receiptSettingsCard), `settings.js` (renderReceiptOptions, offerReceiptShare), `www/js/utils/printer-settings.js` (normalizePrinterSettings), `printer-setup.test.js`.

## Settings › Billing tools

### B-ACC-113 Ignore differences under ₹5
- **Behavior:** Row "Ignore differences under ₹[5]" with a switch, on by default at ₹5; the amount is whole rupees 1–100 (else "Enter whole rupees from 1 to 100" and the saved value comes back); the box is greyed while off. Saved for everyone ("Settings saved for everyone"). Only the owner or a manager allowed in Roles & access can change it; others see it greyed.
- **Who:** everyone sees; owner / allowed manager edit.
- **Status:** `Decided` (D-048)
- **Source:** `settings.js` (renderIgnoreDiff, saveIgnoreDiff), `www/js/utils/bill-checks.js` (ignoreDiffOn).

### B-ACC-133 WhatsApp group's name
- **Behavior:** Card **WhatsApp group** (WhatsApp ग्रुप): one text box, at most 30 characters, saved on this device (`bahi.waGroupName`). The name shows in the "WhatsApp to group (name)" tick of the tick row under Customer | Phone on Purchase, Retail sale and Wholesale and in the "In WhatsApp, pick {name}…" message; empty, that tick is hidden (D-131). It is a label only: the person picks the group in WhatsApp (B-BILL-124).
- **Who:** everyone, per device.
- **Status:** `Decided` (D-129, D-131)
- **Source:** `www/templates/settings.html` (#waGroupCard), `settings.js` (renderWaGroup, saveWaGroup), `www/js/utils/bill-send.js`, `bill-send.test.js`.

### B-ACC-114 Voice billing and beep
- **Behavior:** "Fill a bill line by speaking" (on by default where the device can listen; an off chosen on the device is kept; the microphone is asked at the first use) and "Beep after listening" (greyed while voice billing is off), both saved on this device. Where speech is not available it is off and shows "Not available on this device."
- **Who:** everyone, per device.
- **Status:** `Decided` (D-088 / #663 on by default)
- **Source:** #663, `www/templates/settings.html` (#voiceBillingCard), `www/js/ui/voice-mic.js` (isOn), docs/voice-billing.md, `voice-billing.test.js`.

### B-ACC-115 Photo of weights switch
- **Behavior:** "Read bag weights from a photo", on unless the owner switches it off ("On unless the owner switches it off. …"); saved for everyone. Others see it greyed with "Only the owner can change this." Without the app's security check set up: "Not working in this app yet…" and the Billing button stays hidden.
- **Who:** owners change; everyone sees.
- **Status:** `Decided` (D-088 / #663 on unless the owner switches it off; it replaced D-015's off until switched on)
- **Source:** #663, `settings.js` (savePhotoWeights), `www/js/ui/photo-weights.js` (photoWeightsOn, photoWeightsSettings), `photo-weights.test.js`.

### B-ACC-132 Weights photos kept on this phone
- **Behavior:** Under the Photo of weights switch: "Weights photos kept on this phone: N (X MB)" (0 (0 MB) on a phone that kept none). With photos, **Delete all** asks "Delete the N weights photos kept on this phone? Bills are not changed." and then deletes them from this phone only.
- **Who:** everyone, for their own phone.
- **Status:** `Decided` (D-113).
- **Source:** `www/templates/settings.html` (#weightPhotosKept), `www/js/ui/weight-photo-view.js` (renderKeptLine, deleteAllKept), `weight-photos.test.js`.

### B-ACC-116 Allow Ask on all phones
- **Behavior:** Owners (where Ask can work) see **Ask**: "Allow Ask on all phones", on at first; off stops Ask on every phone at once. Saved for everyone.
- **Who:** owners.
- **Status:** `Decided` (D-033, D-067)
- **Source:** `settings.js` (saveAskAiAll), `www/js/ui/ask-ai-setting.js` (apply).

## Settings › Aadhat

### B-ACC-117 Who sees and edits Aadhat settings
- **Behavior:** **Aadhat settings** shows for owners and managers with Aadhat on. Owners edit; a manager edits only with "Change Aadhat settings" on, else everything is greyed with "Only the owner, or a manager allowed in Roles & access, can change these." Each change saves for everyone as you leave the box ("Changes here save for everyone as soon as you leave a box."); after a save the line reads "Saved for everyone at {time}" and a toast "Settings saved for everyone". Saving needs the internet; refused or changed on another phone → the field goes back to the stored value with the B-ACC-055 messages. Changes are written to the audit log with before → after.
- **Who:** owners, managers.
- **Status:** `Decided` (#84 shopSettings)
- **Source:** `settings.js` (renderShop, markShopSaved, afterRefusedSave), `settings-sections.js` (shop).

### B-ACC-118 Business name and details
- **Behavior:** "Business name" (max 80) and "Address or phone (one line)" (max 120), spaces collapsed; "Printed at the top of bills and statements." The name also shows in the menu head. A name saved only on one phone earlier is kept there until the shop saves one.
- **Who:** owners, allowed managers.
- **Status:** `As built`
- **Source:** `settings.js` (saveBusinessDetails, applySharedSettings).

### B-ACC-119 UPI ID
- **Behavior:** "UPI ID" (max 60, spaces removed) must look like name@handle (letters, numbers, `.`, `_`, `-`, at least 2 before "@", letters after) or be empty; else "This UPI ID is not right. Type it like shopname@okaxis." It is the shop's, used in WhatsApp payment reminders from every phone. A UPI ID typed on one phone before it was shared is saved for everyone once, by an owner or allowed manager.
- **Who:** owners, allowed managers.
- **Status:** `As built`
- **Source:** #510 (U-62), `settings.js` (validUpi, applySharedUpi).

### B-ACC-120 Labour charges
- **Behavior:** "Heavy packet weight" (default 30 kg), "Labour per heavy packet" (default ₹6) and "Package weight for labour" (default 35 kg, 1–200; outside → "Package weight must be between 1 and 200 kg. Not changed."), saved for everyone; blank or invalid values fall back to the defaults. "Enable automatic labour charges by default" (on) is "This phone only." When the shop has none saved yet, the owner's phone saves its own values once.
- **Who:** owners, allowed managers; the auto-labour switch everyone.
- **Status:** `As built`
- **Source:** #20, `settings.js` (saveSettings, saveLabourSettings, applySharedSettings), `www/js/utils/money.js` (DEFAULT_LABOUR_RATE, DEFAULT_HEAVY_WEIGHT, DEFAULT_LABOUR_PACKAGE_KG).

### B-ACC-121 Bill checks limits
- **Behavior:** "Bill checks": "Limits for the red/amber warnings while billing. They apply to everyone; blank = default." Defaults: Oversell block beyond 5 kg; rate far from usual 2×; same bill again within 120 s; bill date ahead by more than 60 min; bill date back by more than 1 day; cash count fine up to ₹50; big difference above ₹200; stock adjustment flagged above 20 kg; 3 refused changes by one person within 10 min raise a flag.
- **Who:** owners, allowed managers.
- **Status:** `As built`
- **Source:** #37, `settings.js` (CHECK_THRESHOLD_FIELDS, saveCheckThresholds), `bill-checks.js` (DEFAULT_THRESHOLDS).

### B-ACC-122 Bill numbers and opening stock
- **Behavior:** "Bill numbers" explains P / S / W + date + day number, shared by every phone, and an offline bill carrying this phone's code; "This phone's code" shows it. "Set opening stock" › **Open stock** goes to Stock and starts the opening stock.
- **Who:** owners, managers.
- **Status:** `Decided` (D-021 offline numbers per device)
- **Source:** `settings.js` (renderShop, openOpeningStock).

## Settings › Rentals

### B-ACC-123 Rentals settings
- **Behavior:** **Rentals settings** shows for anyone with a Rentals role; owners and Rentals managers edit (defaults for new leases, receipt / tenant page header), Rentals members view only. Its data is read only when this group opens. Details: docs/pages/rentals.md.
- **Who:** Rentals roles.
- **Status:** `Decided` (D-023 one Rentals view)
- **Source:** `settings-sections.js` (rentals), `settings.js` (renderRentals).

## Settings › Help & about

### B-ACC-124 Install and about
- **Behavior:** Help & about holds only **Install app** (B-APP-130), **About** ("App Bahi", "by happa", the tagline) and **Usage on this phone** (B-ACC-125). Notifications and App updates are no longer here: they are Settings › Notifications (B-ACC-126) and Settings › Updates (B-ACC-131). Crash reports have no switch: always on in the Android app.
- **Who:** everyone.
- **Status:** `Decided` (crash reports always on: owner decision 24 Nov 2026, ba893632; D-088 / #663 Notifications and Updates moved out)
- **Source:** #663, `www/templates/settings.html` (#settingsHelp), docs/pages/settings.md, docs/error-reporting.md.

### B-ACC-125 Usage on this phone
- **Behavior:** "What is used most on this phone. Kept only on this phone; nothing is sent." Ranges **Today**, **Last 7 days**, **Last 30 days**; **Copy** and **Clear**; empty: "Nothing counted yet."
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `www/js/ui/usage-view.js`, `www/js/utils/usage-stats.js`.

## Settings › Notifications

### B-ACC-126 Notifications group
- **Behavior:** Settings › **Notifications** is its own row, right after Bottom bar (it was a card in Help & about). This phone only: **Phone notifications** (on by default; the first start after sign-in asks the phone once, B-APP-136), "Updates from others" (Rate changes, Item edits, Cash opened, Cash closed, Bills due, Big bills; role changes always come), then for the owner only the shop-wide **Big bill** amount and switch (B-APP-138), "Reminders" (To do, Dues summary, Rent due, Backup check — each only for roles that get it; all on by default) with "Daily summary time" (09:30) in that list. **Send test notification**, or for owners and managers the **Test notifications** panel. Hints are behind ⓘ. Details: B-APP-076 to B-APP-083, B-APP-136, B-APP-138, docs/notifications.md.
- **Who:** everyone; rows per role.
- **Status:** `Decided` (D-024, D-036 for push and bills due; D-088 / #663 own row, on by default; D-087 / #662 Big bill; D-101 Big bills switch, no "managers too")
- **Source:** #663, #662, `www/templates/settings.html` (#settingsNotifications), `www/js/modules/phone-notify.js` (renderSettings), `www/js/utils/phone-reminders.js` (DEFAULT_SUMMARY_TIME, notifyPrefs).

## Settings › Updates

### B-ACC-131 Updates group
- **Behavior:** Settings › **Updates** is its own row, right after Notifications, for everyone. It holds only the app's version and updates (it was App updates in Help & about): see B-APP-125.
- **Who:** everyone.
- **Status:** `Decided` (D-088 / #663)
- **Source:** #663, `www/templates/settings.html` (#settingsUpdates), `settings-sections.js` (updates), `settings-sections.test.js`.

## First run

### B-ACC-127 Set up your shop checklist
- **Behavior:** On Today the owner sees "Set up your shop" with steps **Business name**, **Items and rates**, **Add your team**, **Connect the printer**; a done step shows a ✓, an open one an **Open** button (Settings › Aadhat, Items & rates, Settings › Team, Settings › Printing). Done means: a business name saved; at least one item; Settings › Team opened on this phone; a printer saved on this phone. Buttons **Help & about** and **Hide this list**. It goes when every step is done or it is hidden (per owner, per phone).
- **Who:** owners.
- **Status:** `As built`
- **Source:** #516 (U-58), `www/js/utils/first-run.js` (firstRunSteps, showFirstRun), `www/js/modules/day.js` (firstRunHtml, hideFirstRun).

### B-ACC-128 The first owner of a new project
- **Behavior:** On a fresh project nobody can approve anyone: a sign-up only makes its own pending Member profile, and only an owner changes roles. The first owner is set once outside the app (by the developer, outside the app); after that everything is done in Settings › Team. On their first sign-in the owner's phone lists them as an owner for the never-the-last-owner check about 3 minutes after start-up.
- **Who:** —
- **Status:** `As built`
- **Source:** docs/role-permissions.md "First owner on a fresh Firebase project", `firestore.rules` (canCreateProfile).

## Admin

### B-ACC-129 Admin page
- **Behavior:** **Admin** (owners only; anyone else is refused) has tabs **Users** and **Data** and an "Aadhat settings" link. Users: "Owner N · Managers N · Members N · Waiting for approval N · Removed N", "Approving, roles, password resets and removing people are in Settings › Team." with **Open team**, and **Activity by person** (Today, Last 7 days, This month, Last month: Bills, Bill total, Payments, Edits, Deletes, Last active per person; the audit log is read only when a range is tapped, at most a fixed number of entries, with notes when it is cut, failed, or bills are only those loaded on the phone). Data: owner tools (bill dues in one place, storage, backup check, Clear data: never bills on the live data, only after a backup file and the owner's tick).
- **Who:** owners.
- **Status:** `Decided` (#63 backup before clearing; OD-14 bills never cleared)
- **Source:** `www/js/modules/admin.js` (init, renderUsers, showActivity, renderData), docs/pages/settings.md "Admin".
