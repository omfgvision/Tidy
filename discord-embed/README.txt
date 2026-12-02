DISCORD EMBED SETTINGS
======================

These text files control the preview card Discord (and similar apps) show
when someone pastes a link to the Tidy home page.

Open a file, change the words, save it, and upload the site to Cloudflare
again. Nothing else needs touching. Each file holds one thing only, so
changing one cannot break another.

THE FILES
---------
title.txt              The bold blue title line of the card.
description.txt        The grey text under the title.
site-name.txt          The small text above the title.
main-image.txt         The address of the big picture.
main-image-size.txt    Width x height of that picture, like 1200x630.
second-image.txt       The address of a second picture. Leave the file
                       EMPTY to send only one image.
second-image-size.txt  Width x height of the second picture.

RULES
-----
1. Write plain text only. No quote marks, no HTML.
2. An & sign is fine. The worker makes it safe for you.
3. Leave a file empty to remove that part of the card.
   Empty title.txt or main-image.txt falls back to the normal page values.
4. Image addresses must start with https://
   To use a new picture, put it in the site folder and write its full
   address, for example https://tidy.cold.monster/my-picture.png
5. Only the first line of each file is used.

SHORT TITLES AND DESCRIPTIONS
-----------------------------
Discord cuts long text off. Keep the title under about 60 characters and
the description under about 150.

DISCORD KEEPS OLD CARDS
-----------------------
Discord remembers a link's card for a while. After you upload, test with
the same link plus something on the end, for example
https://tidy.cold.monster/?x=1
That makes Discord fetch a fresh card. The text-file settings apply to
the home page only.

HOW IT WORKS
------------
The file _worker.js in the main folder runs on Cloudflare. When someone
opens the home page it reads these files and swaps the values into the
page's embed tags before sending it. If a file is missing or unreadable,
the original tags in index.html are left alone.

