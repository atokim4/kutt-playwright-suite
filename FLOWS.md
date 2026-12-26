# What the app must do

App: Kutt 3.2.7 (link shortener), commit d29825d2. "User" is a person with an account, "visitor" has none.
Messages are described by meaning; the exact wording may change.

**F1 First start.** With an empty database, the homepage and the sign-in page lead to "create admin". E-mail and
password (8 to 64 characters) create the admin, who can then sign in and sees an Admin link in the menu. After that
the create-admin page leads to sign-in and a second admin cannot be made this way (400). (The app says "welcome" but
does not really sign the admin in at this point: a fault of the untouched app, not part of the flow.)

**F2 Sign-up.** E-mail and password give a "verification mail sent" message, and one mail goes to that address with a
link. Until it is opened, signing in is refused with "not verified". Opening it verifies the account and signs the
person in. The link works once and for 60 minutes. A verified address cannot sign up again. A password under 8
characters is refused with a message.

**F3 Sign-in and sign-out.** Right details lead to the homepage with Settings and Log out in the menu, and no Admin
link for a normal user. A wrong password and an unknown address give the same message and no session (API: 401).
Through the API the right details give 200 and a token. After Log out the settings page is closed again.

**F4 Forgotten password.** The request page gives the same answer for known and unknown addresses; only a known one
gets a mail. Its link opens a "new password" form. Two different entries are refused. After the change the new
password works and the old one does not. The link works once and for 30 minutes.

**F5 Change password.** In Settings. A wrong current password is refused with a message and changes nothing. With the
right one, the new password works and the old one does not.

**F6 Create a link.** A user pastes a long URL and gets a short link, which appears first in their list with target,
description and 0 views. Without a chosen address it gets 6 random characters. A target without "http" gets
"http://". An invalid URL and a URL of the shortener itself are refused with a message. A visitor can make a plain
link, but not one with a password or a chosen address. The API answers 201 with the saved fields; with "reuse" it
returns the user's existing link for the same target.

**F7 Chosen address.** A free address is used exactly as typed. One already in use is refused with a message and the
first link stays as it was. Reserved words (login, settings, admin...) and characters other than letters, digits,
"-" and "_" are refused.

**F8 List and search.** A user sees only their own links, newest first, 10 per page, with next and previous. Search
finds text in target, address and description. The API gives the right total, also for a search.

**F9 Edit a link.** Target, address, description, expiry and password can be changed; what was not touched stays.
After a new address, the old one stops working. An address in use is refused. Saving with no change is refused with
a message. The password can be removed.

**F10 Delete a link.** A dialog asks first. Cancel keeps the link. Delete removes it from the list, and the short
link then leads to the "not found" page (404).

**F11 Link with a password.** Opening it shows a password form and does not reveal the target, also not with "+" at
the end. A wrong password is refused with a message (API: 401). The right one leads to the target. The API marks
the link as protected and never returns the password.

**F12 Link with an expiry.** The user types "2 minutes", "3 hours" or "2 days"; the list shows when it expires.
Before that time the link works. After it (clean-up runs every 30 seconds) it is gone and leads to "not found".
Less than 1 minute, and text that is not a time, are refused with a message.

**F13 Redirect and statistics.** A short link redirects (302) to its target. Every visit by a person adds one to the
view count and to the statistics page, which also shows browser, operating system and referrer. Crawlers are
redirected but not counted. "+" at the end shows the target and counts nothing. An unknown address gives the
"not found" page.

**F14 API key.** Made in Settings and shown there. With it (header X-API-KEY) links can be listed, created, changed
and deleted. No key or a wrong key gives 401. A new key ends the old one.

**F15 Other people's links.** A user cannot see statistics of, change or delete another user's link; nothing about
it changes. An admin can.

**F16 Admin: users.** Only an admin gets into the admin page and the admin API (others: refused, 401 in the API). The
admin sees all users, can create one, and can ban one, with or without their links. A banned user is refused at
sign-in with a "banned" message, their open session and API key stop working (403), and, if chosen, their links lead
to the "banned" page. Banning twice is refused.

**F17 Admin: links.** The admin sees everybody's links and can ban one: it then leads to the "banned" page and no
longer redirects. With "domain" chosen, new links to that target domain are refused.

**F18 Own domain.** A user adds a domain with a homepage in Settings and sees it in the list. A link made on it works
on that domain and not on the main one, and the same address may exist on both. The bare domain leads to the
homepage given. A domain that belongs to someone else can be neither added nor used for a link. After deleting,
it is gone from the list.
