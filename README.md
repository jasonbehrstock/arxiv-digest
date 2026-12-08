# arXiv digest

Streamlined email updates for the arXiv subjects you follow, with your favorite topics and authors appearing at the top of the email.

## Instructions to install the script yourself

1. On a computer, create a blank Google Sheet at [sheets.new](https://sheets.new). 
2. In the spreadsheet, choose **Extensions → Apps Script**.
3. Copy the full text of [arxiv_digest.txt](arxiv_digest.txt). Replace the entire contents of `Code.gs` in Apps Script and save (by clicking the disk icon).
4. Close the spreadsheet tab and reopen the same Sheet from Drive. Look for the **Start here** tab and the **arXiv Digest** menu.

(If **Extensions → Apps Script** gives a file error, try a private browser window signed in only to the Google account that owns the Sheet.)

## If someone shared a Sheet with you

1. Sign in to the Google account that will run the digest and open the Sheet link they sent you. The **Start here** tab explains how to get set up.
2. In the spreadsheet, choose **File → Make a copy** and save it in your Google Drive. The script will then automatically install.
3. Open your copy and follow [Set up delivery](#set-up-delivery) below.

(If **Make a copy** is unavailable, ask the sender to check that your account has access and that copying is enabled.)

## Set up delivery

1. In your own Sheet, choose **arXiv Digest → Settings**. If the menu is missing, close the spreadsheet tab and reopen your Sheet from Drive.
2. Review Google's authorization prompt if it appears, then reopen **Settings** if needed. The script uses access to the current Sheet to create the **Start here** tab.
3. Enter the recipient email address and check the box for at least one arXiv subject. Add optional priority keywords, phrases, or author names (one per line) then click **Save & enable daily checks**. 

Your copy runs under your own Google account with its own settings. Checks run between 1 and 2 a.m. and around 6 a.m. New York time. Use **Check now** for an immediate check or **Pause daily checks** to stop scheduled checks.

## Share with friends

Send its link with **Viewer** access and copying enabled. Friends can read **Start here** and follow the shared-Sheet steps above.


## Enjoy
Created by Jason Behrstock with ChatGPT to avoid the AI slop which was making my daily arxiv browsing less pleasant. 
