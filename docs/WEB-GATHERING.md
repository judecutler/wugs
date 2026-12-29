# wugs is reading my web site

You are probably here because `wugs` appeared in your server's log.

wugs is a free, open-source program linguists use to study languages. For many languages there is little written text to study, and a news site or a blog may be the largest collection there is. A linguist using wugs named your site and asked wugs to read its pages. The program runs on that person's own computer. The wugs project runs no crawler and holds none of your pages.

## What it does

- It reads `robots.txt` first and obeys it, including `Crawl-delay`. If your server cannot answer for `robots.txt`, wugs does not read the site.
- It asks for one page at a time, with at least two seconds between pages.
- It reads only the site the person named. It does not follow links to other sites, and it does not download pictures, sound or video.
- It leaves a page alone if the page says `noindex`, `noai` or `none` in a robots tag, or reserves text and data mining with `tdm-reservation: 1`.
- If your server answers "too many requests" or an error, wugs waits longer. After four in a row it leaves the site alone.
- It keeps the page's main text with its address and date. If the page names no licence, wugs marks the text as restricted, which tells the linguist to ask you before publishing from it.

## Keep it out

Add this to `robots.txt`:

```
User-agent: wugs
Disallow: /
```

wugs reads `robots.txt` again each time someone starts it.

## Talk to us

Something wrong? Open an issue at https://github.com/judecutler/wugs/issues. The person reading your site is not known to us, but we can fix how the program behaves.
