//! Gather texts from web sites (roadmap 75, SCROLLS.md §6): from the
//! addresses a person gives, read each site's own pages at a slow pace and
//! keep their main text, for the person to look over before anything enters
//! the project. A job lives in `<project>/web-gathering/`, beside the log
//! and never in it: it is not synced and not sealed, and it goes on where it
//! stopped after a restart.
//!
//! What it owes the sites (`docs/WEB-GATHERING.md` says so to their owners):
//! robots.txt is obeyed, a site is asked one page at a time with seconds in
//! between, only the sites named are read, a page that asks not to be
//! indexed or mined is left out, and every request says who is asking.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use texting_robots::Robot;
use url::Url;

use crate::interchange::plural;
use crate::langid::{Model, Verdict};
use crate::session::{self, Session};

pub const AGENT: &str = concat!("wugs/", env!("CARGO_PKG_VERSION"), " (+https://github.com/judecutler/wugs/blob/main/docs/WEB-GATHERING.md)");
/// The word robots.txt files name wugs by.
const ROBOT: &str = "wugs";
/// Pages one start may add, and one gathering may hold.
pub const MAX_PAGES: usize = 2000;
const MAX_HELD: usize = 5000;
const MIN_DELAY: u64 = 2;
const MAX_DELAY: u64 = 60;
const MAX_SEEDS: usize = 50;
const MAX_BODY: u64 = 5 << 20;
const MAX_QUEUE: usize = 20_000;
/// A page with fewer letters of main text is a menu or a stub.
const MIN_LETTERS: usize = 200;
/// A site that fails this often in a row is left alone until the next start.
const GIVE_UP: u32 = 4;
/// Pages asked for at most per page kept, so a site with no text ends.
const ASKS_PER_PAGE: usize = 10;
const SAVE_EVERY: usize = 5;

// ---------------------------------------------------------------- the network

#[derive(Clone, Debug, Default)]
pub struct Reply {
    pub status: u16,
    pub location: String,
    pub content_type: String,
    /// `X-Robots-Tag`.
    pub robots_tag: String,
    /// `tdm-reservation`: the W3C note's "1" means text and data mining is reserved.
    pub reserved: bool,
    pub body: Vec<u8>,
}

pub type Get<'a> = &'a dyn Fn(&str) -> Result<Reply, String>;

pub fn get(url: &str) -> Result<Reply, String> {
    use std::io::Read;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(40)))
        .timeout_recv_body(Some(Duration::from_secs(120)))
        .http_status_as_error(false)
        // Redirects are followed by hand: another site is never entered.
        .max_redirects(0)
        .max_redirects_will_error(false)
        .user_agent(AGENT)
        .build()
        .into();
    let mut r = agent.get(url).header("accept", "text/html,application/xhtml+xml,application/xml;q=0.8").call().map_err(|e| e.to_string())?;
    let header = |name: &str| r.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let mut out = Reply { status: r.status().as_u16(), location: header("location"), content_type: header("content-type").to_lowercase(), robots_tag: header("x-robots-tag").to_lowercase(), reserved: header("tdm-reservation").trim() == "1", body: Vec::new() };
    // A film or an archive behind a page's address is not read at all.
    if textual(&out.content_type) {
        r.body_mut().as_reader().take(MAX_BODY).read_to_end(&mut out.body).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

fn textual(content_type: &str) -> bool {
    content_type.is_empty() || content_type.starts_with("text/") || content_type.contains("html") || content_type.contains("xml")
}

// ---------------------------------------------------------------- addresses

/// A site address as typed: `https://` when no scheme is given.
pub fn seed(typed: &str) -> Result<String, String> {
    let t = typed.trim();
    let full = if t.contains("://") { t.to_string() } else { format!("https://{t}") };
    let u = Url::parse(&full).map_err(|_| format!("«{t}» is not a web address."))?;
    let host = u.host_str().unwrap_or("");
    if !matches!(u.scheme(), "http" | "https") || !host.contains('.') || !u.username().is_empty() || u.password().is_some() {
        return Err(format!("«{t}» is not a web address."));
    }
    clean(u).ok_or_else(|| format!("«{t}» is not a page wugs can read."))
}

/// An address without its fragment and trackers; None for a file that is not a page.
fn clean(mut u: Url) -> Option<String> {
    const FILES: [&str; 38] = [
        "jpg", "jpeg", "png", "gif", "webp", "svg", "ico", "bmp", "tif", "tiff", "mp3", "mp4", "m4a", "wav", "ogg", "avi", "mov", "wmv", "flv", "webm", "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "zip", "rar", "7z", "gz", "exe",
        "apk", "css", "js", "json", "epub", "djvu",
    ];
    if !matches!(u.scheme(), "http" | "https") || u.as_str().len() > 1000 {
        return None;
    }
    let last = u.path().rsplit('/').next().unwrap_or("").to_ascii_lowercase();
    if last.rsplit_once('.').is_some_and(|(_, e)| FILES.contains(&e)) {
        return None;
    }
    u.set_fragment(None);
    let kept: Vec<(String, String)> = u.query_pairs().filter(|(k, _)| !k.starts_with("utm_") && !matches!(k.as_ref(), "fbclid" | "gclid" | "yclid" | "PHPSESSID")).map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
    if kept.is_empty() {
        u.set_query(None);
    } else if kept.len() != u.query_pairs().count() {
        u.query_pairs_mut().clear().extend_pairs(kept);
    }
    Some(u.into())
}

/// The site an address belongs to: its host, `www.` aside.
pub fn site(url: &str) -> String {
    let host = Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_lowercase)).unwrap_or_default();
    host.strip_prefix("www.").unwrap_or(&host).to_string()
}

// ---------------------------------------------------------------- the job

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Left {
    /// robots.txt says no.
    pub robots: usize,
    /// The page asks not to be indexed or mined.
    pub reserved: usize,
    /// Too little text: a menu, a stub, a gallery.
    pub short: usize,
    pub duplicate: usize,
    /// Not a page, moved to another site, or not found.
    pub other: usize,
    pub failed: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Job {
    pub seeds: Vec<String>,
    pub max_pages: usize,
    pub delay_seconds: u64,
    pub asked: usize,
    pub kept: usize,
    pub left: Left,
    /// What the last run ended with, in words; empty while it runs.
    pub ended: String,
    pub queue: VecDeque<String>,
    pub seen: HashSet<String>,
    /// Hashes of kept texts.
    pub texts: HashSet<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Page {
    pub url: String,
    pub title: String,
    pub author: String,
    /// The day it was published, when the page says.
    pub date: String,
    pub accessed: String,
    pub licence: String,
    /// The language the page declares.
    pub lang: String,
    pub paragraphs: Vec<String>,
}

pub fn folder(root: &Path) -> PathBuf {
    root.join("web-gathering")
}

impl Job {
    pub fn load(root: &Path) -> Option<Job> {
        let mut job: Job = serde_json::from_str(&fs::read_to_string(folder(root).join("job.json")).ok()?).ok()?;
        // A crash loses at most the pages asked since the last save; the
        // ones kept meanwhile are in the pages file.
        let pages = pages(root);
        job.kept = pages.len();
        for p in pages {
            job.texts.insert(text_hash(&p.paragraphs));
            job.seen.insert(p.url);
        }
        Some(job)
    }

    pub fn save(&self, root: &Path) -> Result<(), String> {
        crate::kits::write_atomic(&folder(root).join("job.json"), &serde_json::to_string(self).map_err(|e| e.to_string())?)
    }

    fn add(&mut self, url: String) {
        if self.queue.len() < MAX_QUEUE && !self.seen.contains(&url) {
            self.seen.insert(url.clone());
            self.queue.push_back(url);
        }
    }

    /// Ready to run: new seeds added, the ones there looked at again for new
    /// pages, and up to `more` pages kept beyond those it has.
    pub fn start(&mut self, seeds: &[String], more: usize, delay: u64) -> Result<(), String> {
        for s in seeds {
            let s = seed(s)?;
            if !self.seeds.contains(&s) {
                self.seeds.push(s);
            }
        }
        if self.seeds.is_empty() {
            return Err("Name at least one site to gather from.".into());
        }
        if self.seeds.len() > MAX_SEEDS {
            return Err(format!("At most {MAX_SEEDS} sites in one gathering."));
        }
        if self.kept >= MAX_HELD {
            return Err(format!("This gathering holds {MAX_HELD} pages, the most it can. Add the ones you want, then start over."));
        }
        self.max_pages = (self.kept + more.clamp(1, MAX_PAGES)).min(MAX_HELD);
        self.delay_seconds = delay.clamp(MIN_DELAY, MAX_DELAY);
        self.ended.clear();
        for s in self.seeds.clone().into_iter().rev() {
            self.seen.insert(s.clone());
            if !self.queue.contains(&s) {
                self.queue.push_front(s);
            }
        }
        Ok(())
    }
}

pub fn pages(root: &Path) -> Vec<Page> {
    let text = fs::read(folder(root).join("pages.jsonl")).unwrap_or_default();
    text.split(|b| *b == b'\n').filter_map(|l| serde_json::from_slice(l).ok()).collect()
}

fn keep(root: &Path, page: &Page) -> Result<(), String> {
    let path = folder(root).join("pages.jsonl");
    let mut line = serde_json::to_vec(page).map_err(|e| e.to_string())?;
    // A line a crash tore ends here, so it never swallows this one.
    line.insert(0, b'\n');
    line.push(b'\n');
    fs::OpenOptions::new().create(true).append(true).open(&path).and_then(|mut f| f.write_all(&line)).map_err(|e| format!("{}: {e}", path.display()))
}

fn text_hash(paragraphs: &[String]) -> String {
    let mut h = Sha256::new();
    for p in paragraphs {
        h.update(p.to_lowercase().as_bytes());
        h.update([0]);
    }
    h.finalize().iter().take(16).map(|b| format!("{b:02x}")).collect()
}

// ---------------------------------------------------------------- reading a page

/// A page's bytes as text: the byte-order mark, the header's charset, the page's own, else UTF-8 or Windows-1252.
fn decode(content_type: &str, body: &[u8]) -> String {
    let named = |s: &str| {
        let at = s.find("charset=")? + 8;
        let label: String = s[at..].trim_start_matches(['"', '\'']).chars().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')).collect();
        encoding_rs::Encoding::for_label(label.as_bytes())
    };
    let head = String::from_utf8_lossy(&body[..body.len().min(4096)]).to_lowercase();
    let encoding = encoding_rs::Encoding::for_bom(body)
        .map(|(e, _)| e)
        .or_else(|| named(content_type))
        .or_else(|| named(&head))
        .unwrap_or(if std::str::from_utf8(body).is_ok() { encoding_rs::UTF_8 } else { encoding_rs::WINDOWS_1252 });
    encoding.decode(body).0.into_owned()
}

enum Content {
    Page(Box<Page>),
    Short,
    Reserved,
}

fn says(list: &str, words: &[&str]) -> bool {
    list.to_lowercase().split([',', ';', ' ']).any(|w| words.contains(&w.trim()))
}

/// A page's main text, and the addresses it links to.
fn read_page(url: &str, reply: &Reply, today: &str) -> (Content, Vec<String>) {
    let html = decode(&reply.content_type, &reply.body);
    let doc = dom_query::Document::from(html.as_str());
    let meta = |sel: &str| doc.select(sel).attr("content").map(|v| v.to_string()).unwrap_or_default();
    let robots = format!("{},{},{}", reply.robots_tag, meta("meta[name=robots]"), meta(&format!("meta[name={ROBOT}]")));
    let base = Url::parse(url).ok().map(|u| doc.select("base[href]").attr("href").and_then(|b| u.join(&b).ok()).unwrap_or(u));
    let mut links = Vec::new();
    if !says(&robots, &["nofollow", "none"]) {
        for a in doc.select("a[href]").iter() {
            if a.attr("rel").is_some_and(|r| says(&r, &["nofollow", "sponsored"])) {
                continue;
            }
            let href = a.attr_or("href", "");
            if let Some(u) = base.as_ref().and_then(|b| b.join(href.trim()).ok()).and_then(clean) {
                links.push(u);
            }
        }
    }
    if says(&robots, &["noindex", "none", "noai"]) || reply.reserved || meta("meta[name=tdm-reservation]").trim() == "1" {
        return (Content::Reserved, links);
    }
    let licence = ["a[rel~=license]", "link[rel~=license]", "a[href*='creativecommons.org/licenses/']", "a[href*='creativecommons.org/publicdomain/']"]
        .iter()
        .find_map(|s| doc.select(s).attr("href"))
        .and_then(|h| base.as_ref()?.join(h.trim()).ok())
        .map(|u| licence_name(u.as_str()))
        .unwrap_or_default();
    // The page's own name for itself, when it is on the same site.
    let canonical = doc.select("link[rel=canonical]").attr("href").and_then(|h| base.as_ref()?.join(h.trim()).ok()).and_then(clean).filter(|c| site(c) == site(url));
    let lang = doc.select("html").attr("lang").map(|l| l.trim().to_string()).unwrap_or_default();
    let Ok(article) = dom_smoothie::Readability::new(html.as_str(), Some(url), None).and_then(|mut r| r.parse()) else {
        return (Content::Short, links);
    };
    let line = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
    // Cells and definitions end a line too, or their words run together.
    let mut content = article.content.to_string();
    for tag in ["</dt>", "</dd>", "</td>", "</th>", "</caption>", "</figcaption>"] {
        content = content.replace(tag, &format!("<br>{tag}"));
    }
    let content = dom_query::Document::fragment(content).formatted_text();
    let paragraphs: Vec<String> = content.lines().map(line).filter(|l| l.chars().any(char::is_alphabetic)).collect();
    if paragraphs.iter().map(|p| p.chars().filter(|c| c.is_alphabetic()).count()).sum::<usize>() < MIN_LETTERS {
        return (Content::Short, links);
    }
    let day = |d: &str| {
        let d: String = d.trim().chars().take(10).collect();
        (d.len() == 10 && d.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() })).then_some(d)
    };
    let title = line(&article.title);
    let page = Page {
        url: canonical.unwrap_or_else(|| url.to_string()),
        title: if title.is_empty() { url.to_string() } else { title.chars().take(200).collect() },
        author: article.byline.as_deref().map(line).unwrap_or_default().chars().take(200).collect(),
        date: article.published_time.as_deref().and_then(day).unwrap_or_default(),
        accessed: today.to_string(),
        licence,
        lang,
        paragraphs,
    };
    (Content::Page(Box::new(page)), links)
}

/// A Creative Commons address as its short name; another licence keeps its address.
fn licence_name(href: &str) -> String {
    let Some(rest) = href.split_once("creativecommons.org/").map(|x| x.1) else { return href.chars().take(200).collect() };
    let parts: Vec<&str> = rest.split('/').collect();
    match parts.as_slice() {
        ["licenses", kind, version, ..] => format!("CC {} {version}", kind.to_uppercase()),
        ["publicdomain", "zero", version, ..] => format!("CC0 {version}"),
        ["publicdomain", ..] => "Public domain".into(),
        _ => href.chars().take(200).collect(),
    }
}

/// The addresses in a sitemap or a feed; None when it is neither.
fn listed(text: &str) -> Option<Vec<String>> {
    let head: String = text.chars().take(2000).collect();
    let is = |t: &str| head.contains(t);
    let plain = |s: &str| s.trim().trim_start_matches("<![CDATA[").trim_end_matches("]]>").trim().replace("&amp;", "&");
    let find = |re: &str| -> Vec<String> { regex::Regex::new(re).expect("a fixed pattern").captures_iter(text).map(|c| plain(&c[1])).collect() };
    if is("<urlset") || is("<sitemapindex") {
        return Some(find(r"(?s)<loc>(.*?)</loc>"));
    }
    if is("<rss") || is("<rdf:RDF") {
        return Some(find(r"(?s)<link>(.*?)</link>"));
    }
    is("<feed").then(|| find(r#"<link\b[^>]*\bhref=["']([^"']+)["']"#))
}

// ---------------------------------------------------------------- running

struct Host {
    robot: Option<Robot>,
    delay: Duration,
    last: Instant,
    failures: u32,
}

pub struct Run<'a> {
    pub root: &'a Path,
    pub today: &'a str,
    pub get: Get<'a>,
    /// Wait this long; false when asked to stop meanwhile.
    pub wait: &'a dyn Fn(Duration) -> bool,
    pub report: &'a dyn Fn(&Job),
}

impl Run<'_> {
    /// Get an address, following redirects inside its site.
    fn follow(&self, url: &str) -> Result<(String, Reply), String> {
        let mut at = url.to_string();
        for _ in 0..5 {
            let r = (self.get)(&at)?;
            if !(300..400).contains(&r.status) || r.location.is_empty() {
                return Ok((at, r));
            }
            let next = Url::parse(&at).ok().and_then(|u| u.join(&r.location).ok()).map(|mut u| {
                u.set_fragment(None);
                u.to_string()
            });
            match next {
                Some(n) if site(&n) == site(url) => at = n,
                _ => return Ok((at, Reply { status: 404, ..Reply::default() })),
            }
        }
        Ok((at, Reply { status: 404, ..Reply::default() }))
    }

    fn host(&self, job: &mut Job, origin: &str) -> Host {
        let reply = self.follow(&format!("{origin}/robots.txt"));
        // As RFC 9309 has it: no such file allows everything, and a site
        // that cannot say is not entered.
        let robot = match &reply {
            Ok((_, r)) if r.status == 200 => Robot::new(ROBOT, &r.body[..r.body.len().min(500 * 1024)]).ok(),
            Ok((_, r)) if (400..500).contains(&r.status) && r.status != 429 => Robot::new(ROBOT, b"").ok(),
            _ => None,
        };
        let asked = robot.as_ref().and_then(|r| r.delay).filter(|d| d.is_finite() && *d > 0.0).map_or(0.0, |d| d.min(300.0));
        for s in robot.iter().flat_map(|r| &r.sitemaps) {
            if let Some(u) = Url::parse(s).ok().and_then(clean).filter(|u| site(u) == site(origin)) {
                job.add(u);
            }
        }
        let delay = Duration::from_secs(job.delay_seconds).max(Duration::from_secs_f32(asked));
        Host { robot, delay, last: Instant::now(), failures: 0 }
    }

    /// Work through the queue until it is empty, full, or told to stop.
    pub fn go(&self, job: &mut Job) -> Result<(), String> {
        fs::create_dir_all(folder(self.root)).map_err(|e| e.to_string())?;
        let sites: HashSet<String> = job.seeds.iter().map(|s| site(s)).collect();
        let mut hosts: HashMap<String, Host> = HashMap::new();
        let mut resting: HashSet<String> = HashSet::new();
        let mut tries: HashMap<String, u32> = HashMap::new();
        let origin = |u: &str| Url::parse(u).map(|u| u.origin().ascii_serialization()).unwrap_or_default();
        let before = (job.asked, job.kept);
        let ended = loop {
            if job.kept >= job.max_pages {
                break format!("It has the {} it was asked for.", plural(job.kept - before.1, "page", "pages"));
            }
            if job.asked - before.0 >= (job.max_pages - before.1.min(job.max_pages)).saturating_mul(ASKS_PER_PAGE) {
                break "It stopped: most pages here hold no text worth keeping.".into();
            }
            // The site that has waited longest goes next, so several sites
            // are read side by side at each one's own pace.
            let now = Instant::now();
            let ready = |u: &str| hosts.get(&origin(u)).map_or(now, |h| h.last + h.delay);
            let Some(i) = (0..job.queue.len()).filter(|i| !resting.contains(&origin(&job.queue[*i]))).min_by_key(|i| (ready(&job.queue[*i]).max(now), *i)) else {
                break if resting.is_empty() { "It has read every page it could find.".into() } else { format!("{} stopped answering. Start again later to go on.", resting.iter().map(|o| site(o)).collect::<Vec<_>>().join(", ")) };
            };
            let url = job.queue[i].clone();
            let pause = ready(&url).saturating_duration_since(now);
            if !(self.wait)(pause) {
                break "Stopped. Start again to go on from here.".into();
            }
            let at = origin(&url);
            if !hosts.contains_key(&at) {
                let h = self.host(job, &at);
                if h.robot.is_none() {
                    resting.insert(at);
                    continue;
                }
                // The first page waits its turn after robots.txt too.
                hosts.insert(at, h);
                continue;
            }
            job.queue.remove(i);
            let host = hosts.get_mut(&at).expect("just met");
            if !host.robot.as_ref().is_some_and(|r| r.allowed(&url)) {
                job.left.robots += 1;
                continue;
            }
            let reply = self.follow(&url);
            host.last = Instant::now();
            job.asked += 1;
            match reply {
                Err(_) => {
                    host.failures += 1;
                    job.left.failed += 1;
                }
                Ok((_, r)) if r.status == 429 || r.status >= 500 => {
                    // Asked too much, or in trouble: back off and try this page again later.
                    host.failures += 1;
                    host.delay = (host.delay * 2).min(Duration::from_secs(600));
                    let n = tries.entry(url.clone()).or_default();
                    *n += 1;
                    if *n < 3 {
                        job.queue.push_back(url);
                    } else {
                        job.left.failed += 1;
                    }
                }
                Ok((_, r)) if r.status != 200 => {
                    host.failures = 0;
                    job.left.other += 1;
                }
                Ok((now_at, r)) => {
                    host.failures = 0;
                    // A redirect inside the site may lead somewhere robots.txt closes.
                    if now_at != url && !host.robot.as_ref().is_some_and(|x| x.allowed(&now_at)) {
                        job.left.robots += 1;
                    } else {
                        self.take(job, &sites, &now_at, &r)?;
                    }
                }
            }
            if host.failures >= GIVE_UP {
                resting.insert(at);
            }
            if job.asked % SAVE_EVERY == 0 {
                job.save(self.root)?;
            }
            (self.report)(job);
        };
        job.ended = ended;
        job.save(self.root)?;
        (self.report)(job);
        Ok(())
    }

    fn take(&self, job: &mut Job, sites: &HashSet<String>, url: &str, r: &Reply) -> Result<(), String> {
        let ours = |u: &String| sites.contains(&site(u));
        if !textual(&r.content_type) {
            job.left.other += 1;
            return Ok(());
        }
        if !r.content_type.is_empty() && !r.content_type.contains("html") {
            match listed(&decode(&r.content_type, &r.body)) {
                Some(found) => found.iter().filter_map(|u| Url::parse(u).ok().and_then(clean)).filter(ours).for_each(|u| job.add(u)),
                None => job.left.other += 1,
            }
            return Ok(());
        }
        let (content, links) = read_page(url, r, self.today);
        links.into_iter().filter(ours).for_each(|u| job.add(u));
        match content {
            Content::Short => job.left.short += 1,
            Content::Reserved => job.left.reserved += 1,
            Content::Page(p) => {
                if !job.texts.insert(text_hash(&p.paragraphs)) {
                    job.left.duplicate += 1;
                } else {
                    job.seen.insert(p.url.clone());
                    keep(self.root, &p)?;
                    job.kept += 1;
                }
            }
        }
        Ok(())
    }
}

// ---------------------------------------------------------------- looking it over

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageView {
    pub url: String,
    pub title: String,
    pub site: String,
    pub date: String,
    pub licence: String,
    pub words: usize,
    /// Does it read like the project's own texts.
    pub reads: Verdict,
    /// Paragraphs left out: in another language, or the same on many pages of the site.
    pub foreign: usize,
    pub repeated: usize,
    pub sample: String,
    /// A page that says nearly the same.
    pub like: String,
    /// The project has a text from this address.
    pub here: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    pub pages: Vec<PageView>,
    /// False when the project has too little text to judge a language by.
    pub judged: bool,
}

struct Kept {
    paragraphs: Vec<String>,
    reads: Verdict,
    foreign: usize,
    repeated: usize,
}

/// Each page's paragraphs without the ones a site repeats and the ones in another language.
/// Pages outside `only` are not judged. A page that reads as another language
/// keeps all it says: whoever chooses it anyway wants it whole.
fn sift(pages: &[Page], model: Option<&Model>, only: Option<&HashSet<String>>) -> Vec<Kept> {
    let mut on: HashMap<(String, &str), usize> = HashMap::new();
    let mut per_site: HashMap<String, usize> = HashMap::new();
    for p in pages {
        *per_site.entry(site(&p.url)).or_default() += 1;
        for t in p.paragraphs.iter().map(String::as_str).collect::<HashSet<_>>() {
            *on.entry((site(&p.url), t)).or_default() += 1;
        }
    }
    pages
        .iter()
        .map(|p| {
            let s = site(&p.url);
            // Three pages with the same words is a banner, not a coincidence;
            // on a large site, a twentieth of the pages.
            let many = (per_site[&s] / 20).max(3);
            let own: Vec<&String> = p.paragraphs.iter().filter(|t| on[&(s.clone(), t.as_str())] < many).collect();
            let repeated = p.paragraphs.len() - own.len();
            let Some(m) = model.filter(|_| only.is_none_or(|o| o.contains(&p.url))) else { return Kept { paragraphs: own.into_iter().cloned().collect(), reads: Verdict::Unknown, foreign: 0, repeated } };
            let mut r = m.read(&own);
            if r.verdict == Verdict::No {
                r.foreign.clear();
            }
            Kept { foreign: r.foreign.len(), paragraphs: own.into_iter().enumerate().filter(|(i, _)| !r.foreign.contains(i)).map(|(_, t)| t.clone()).collect(), reads: r.verdict, repeated }
        })
        .collect()
}

/// The 64 smallest hashes of a text's five-word runs: two texts share about
/// as many of these as they share runs.
fn sketch(paragraphs: &[String]) -> Vec<u64> {
    use std::hash::{Hash, Hasher};
    let words: Vec<String> = paragraphs.iter().flat_map(|p| wugs_model::words_of(p)).map(|w| w.to_lowercase()).collect();
    let mut all: Vec<u64> = words
        .windows(5.min(words.len().max(1)))
        .map(|w| {
            let mut h = std::collections::hash_map::DefaultHasher::new();
            w.hash(&mut h);
            h.finish()
        })
        .collect();
    all.sort_unstable();
    all.dedup();
    all.truncate(64);
    all
}

/// The share of runs two sketches have in common.
fn alike(a: &[u64], b: &[u64]) -> f64 {
    let n = a.len().min(b.len());
    if n == 0 {
        return 0.0;
    }
    let mut both: Vec<u64> = a.iter().chain(b).copied().collect();
    both.sort_unstable();
    both.dedup();
    both.truncate(n);
    both.iter().filter(|h| a.binary_search(h).is_ok() && b.binary_search(h).is_ok()).count() as f64 / both.len() as f64
}

/// Everything gathered, judged against the project's own texts. `here` holds
/// the addresses the project's texts came from.
pub fn review(pages: &[Page], model: Option<&Model>, here: &HashSet<String>) -> Review {
    let mut seen: Vec<(Vec<u64>, String)> = Vec::new();
    let views = pages
        .iter()
        .zip(sift(pages, model, None))
        .map(|(p, k)| {
            let s = sketch(&k.paragraphs);
            let like = seen.iter().find(|(o, _)| alike(o, &s) >= 0.8).map(|(_, u)| u.clone()).unwrap_or_default();
            if like.is_empty() {
                seen.push((s, p.url.clone()));
            }
            PageView {
                url: p.url.clone(),
                title: p.title.clone(),
                site: site(&p.url),
                date: p.date.clone(),
                licence: p.licence.clone(),
                words: k.paragraphs.iter().map(|t| wugs_model::words_of(t).len()).sum(),
                reads: k.reads,
                foreign: k.foreign,
                repeated: k.repeated,
                sample: k.paragraphs.iter().max_by_key(|t| t.chars().count().min(240)).map(|t| t.chars().take(240).collect()).unwrap_or_default(),
                like,
                here: here.contains(&p.url),
            }
        })
        .collect();
    Review { pages: views, judged: model.is_some() }
}

/// The addresses this project's texts came from.
pub fn sources(s: &mut Session) -> Result<HashSet<String>, String> {
    let p = session::project(s)?;
    let mut out = HashSet::new();
    for t in p.proj.entities_of_kind("text")? {
        out.extend(p.proj.field_str(&t, "meta:source")?);
    }
    Ok(out)
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    /// The first new text, to show.
    pub text: Option<String>,
    pub lines: Vec<String>,
}

/// The chosen pages as texts, each with where it came from. A page with no
/// licence of its own comes in restricted: it can be read and counted here,
/// and an export or a seal says it is not open.
pub fn import(s: &mut Session, pages: &[Page], model: Option<&Model>, chosen: &HashSet<String>) -> Result<Added, String> {
    let here = sources(s)?;
    let kept = sift(pages, model, Some(chosen));
    let p = session::project(s)?;
    let tier = session::utterance_tier(p)?;
    let mut out = Added::default();
    let (mut added, mut sentences, mut closed, mut again) = (0usize, 0usize, 0usize, 0usize);
    let mut meta = Vec::new();
    for (page, k) in pages.iter().zip(kept).filter(|(x, _)| chosen.contains(&x.url)) {
        if here.contains(&page.url) {
            again += 1;
            continue;
        }
        let (units, _) = crate::plaintext::segments(&k.paragraphs.join("\n\n"));
        let units: Vec<String> = units.iter().map(|u| p.proj.nfc(u)).collect();
        if units.is_empty() {
            continue;
        }
        let refs: Vec<&str> = units.iter().map(String::as_str).collect();
        let (text, _) = p.import_written_text(&p.proj.nfc(&page.title), &tier, &refs)?;
        if page.licence.is_empty() {
            p.set_access(&text, "restricted")?;
            closed += 1;
        }
        let licence = if page.licence.is_empty() { "unknown" } else { &page.licence };
        for (key, v) in [("source", page.url.as_str()), ("publisher", &site(&page.url)), ("author", &page.author), ("date", &page.date), ("licence", licence), ("genre", "web"), ("accessed", &page.accessed)] {
            if !v.is_empty() {
                meta.push((text.clone(), key.to_string(), v.to_string()));
            }
        }
        out.text.get_or_insert(text);
        added += 1;
        sentences += units.len();
    }
    p.import_text_metadata(&meta)?;
    if added > 0 {
        out.lines.push(format!("{}, {}. Each keeps its address and the day it was read.", plural(added, "new text", "new texts"), plural(sentences, "sentence", "sentences")));
    }
    if closed > 0 {
        out.lines.push(format!("{} no licence, so {} marked restricted: ask the site before you publish from {}.", if closed == 1 { "One names".to_string() } else { format!("{closed} name") }, if closed == 1 { "it is" } else { "they are" }, if closed == 1 { "it" } else { "them" }));
    }
    if again > 0 {
        out.lines.push(format!("{} already here, so not added again.", plural(again, "page was", "pages were")));
    }
    if out.lines.is_empty() {
        out.lines.push("Nothing was added.".into());
    }
    Ok(out)
}

// ---------------------------------------------------------------- in the app

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobView {
    pub exists: bool,
    pub running: bool,
    pub seeds: Vec<String>,
    pub max_pages: usize,
    pub delay_seconds: u64,
    pub asked: usize,
    pub kept: usize,
    pub waiting: usize,
    pub left: Left,
    pub ended: String,
}

fn view_of(job: &Job, running: bool) -> JobView {
    JobView { exists: true, running, seeds: job.seeds.clone(), max_pages: job.max_pages, delay_seconds: job.delay_seconds, asked: job.asked, kept: job.kept, waiting: job.queue.len(), left: job.left.clone(), ended: job.ended.clone() }
}

struct Running {
    root: PathBuf,
    stop: Arc<AtomicBool>,
    now: Arc<Mutex<JobView>>,
}

/// The one gathering this run of wugs has going, whichever project is open.
#[derive(Default)]
pub struct Gathering(Mutex<Option<Running>>);

impl Gathering {
    fn current(&self, root: &Path) -> Option<JobView> {
        let held = self.0.lock().expect("gathering lock");
        held.as_ref().filter(|r| r.root == root).map(|r| r.now.lock().expect("job lock").clone())
    }

    pub fn view(&self, root: &Path) -> JobView {
        match self.current(root) {
            Some(v) if v.running => v,
            _ => Job::load(root).map(|j| view_of(&j, false)).unwrap_or_default(),
        }
    }

    pub fn start(&self, root: &Path, seeds: &[String], max_pages: usize, delay: u64, today: &str) -> Result<JobView, String> {
        let mut held = self.0.lock().expect("gathering lock");
        if let Some(r) = held.as_ref().filter(|r| r.now.lock().expect("job lock").running) {
            return Err(if r.root == root { "It is already gathering.".into() } else { "wugs is gathering for another project. Stop that one first.".to_string() });
        }
        let mut job = Job::load(root).unwrap_or_default();
        job.start(seeds, max_pages, delay)?;
        job.save(root)?;
        let first = view_of(&job, true);
        let (stop, now) = (Arc::new(AtomicBool::new(false)), Arc::new(Mutex::new(first.clone())));
        *held = Some(Running { root: root.into(), stop: stop.clone(), now: now.clone() });
        let (root, today) = (root.to_path_buf(), today.to_string());
        std::thread::Builder::new()
            .name("wugs-gather".into())
            .spawn(move || {
                let wait = |d: Duration| {
                    let end = Instant::now() + d;
                    loop {
                        if stop.load(Ordering::Relaxed) {
                            return false;
                        }
                        let left = end.saturating_duration_since(Instant::now());
                        if left.is_zero() {
                            return true;
                        }
                        std::thread::sleep(left.min(Duration::from_millis(200)));
                    }
                };
                let report = |j: &Job| *now.lock().expect("job lock") = view_of(j, true);
                let run = Run { root: &root, today: &today, get: &get, wait: &wait, report: &report };
                // A page no parser survives must not leave the job "running" for good.
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run.go(&mut job)));
                if !matches!(result, Ok(Ok(()))) {
                    job.ended = match result {
                        Ok(Err(e)) => format!("It stopped: {e}"),
                        _ => "It stopped on a page it could not read. Start again to go on.".into(),
                    };
                    job.save(&root).ok();
                }
                *now.lock().expect("job lock") = view_of(&job, false);
            })
            .map_err(|e| e.to_string())?;
        Ok(first)
    }

    pub fn stop(&self) {
        if let Some(r) = self.0.lock().expect("gathering lock").as_ref() {
            r.stop.store(true, Ordering::Relaxed);
        }
    }

    /// Forget the job and the pages it gathered; texts added from them stay.
    pub fn clear(&self, root: &Path) -> Result<JobView, String> {
        if self.current(root).is_some_and(|v| v.running) {
            return Err("Stop it first.".into());
        }
        let dir = folder(root);
        if dir.exists() {
            fs::remove_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        }
        Ok(JobView::default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// A stand-in web: what is at each address, and what was asked for when.
    #[derive(Default)]
    struct Web {
        at: HashMap<String, Reply>,
        asked: RefCell<Vec<String>>,
        waited: RefCell<Vec<Duration>>,
    }

    const LOREM: [&str; 3] = [
        "Kesi tuna lomi rape sitela, naku melo tira kesi. Lomi tuna rasike pelo nasi tukera, simo lara kesi peta.",
        "Rape sitela kesi lomitu nara, pelo tuna mika silo raketi. Tuna lomi kesi rapelo, nasi melo tira tukesi lara.",
        "Mika silo tuna kesi raketi nara lomi. Pelo nasi tukera simo lara, kesi peta rape sitela naku melo tira.",
    ];

    fn article(title: &str, extra: &str, head: &str, body: &[&str]) -> String {
        format!(
            "<!doctype html><html lang=\"xx\"><head><title>{title}</title>{head}</head><body><nav><ul><li><a href=\"/\">Home</a></li><li><a href=\"/about\">About</a></li></ul></nav><main><article><h1>{title}</h1>{}</article></main>{extra}<footer>© the paper</footer></body></html>",
            body.iter().map(|p| format!("<p>{p}</p>")).collect::<String>()
        )
    }

    impl Web {
        fn put(&mut self, url: &str, content_type: &str, body: impl Into<Vec<u8>>) {
            self.at.insert(url.into(), Reply { status: 200, content_type: content_type.into(), body: body.into(), ..Reply::default() });
        }

        fn page(&mut self, url: &str, html: String) {
            self.put(url, "text/html; charset=utf-8", html);
        }

        fn go(&self, root: &Path, job: &mut Job) {
            let get = |u: &str| {
                self.asked.borrow_mut().push(u.to_string());
                Ok(self.at.get(u).cloned().unwrap_or(Reply { status: 404, content_type: "text/html".into(), ..Reply::default() }))
            };
            let wait = |d: Duration| {
                self.waited.borrow_mut().push(d);
                true
            };
            Run { root, today: "2026-12-30", get: &get, wait: &wait, report: &|_| {} }.go(job).unwrap();
        }

        fn asked_for(&self, url: &str) -> usize {
            self.asked.borrow().iter().filter(|u| *u == url).count()
        }
    }

    fn root() -> PathBuf {
        let d = std::env::temp_dir().join(format!("wugs-gather-{}", wugs_model::ulid()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn addresses_are_cleaned_and_kept_to_their_site() {
        assert_eq!(seed("news.example.org").unwrap(), "https://news.example.org/");
        assert_eq!(seed(" http://a.org/x?utm_source=q&id=3#top ").unwrap(), "http://a.org/x?id=3");
        for bad in ["", "localhost", "ftp://a.org", "https://me:pw@a.org", "file:///etc/passwd", "a.org/film.mp4"] {
            assert!(seed(bad).is_err(), "{bad}");
        }
        assert_eq!(site("https://www.News.example.org:8080/a"), "news.example.org");
        assert_eq!(licence_name("https://creativecommons.org/licenses/by-sa/4.0/deed.en"), "CC BY-SA 4.0");
        assert_eq!(licence_name("https://creativecommons.org/publicdomain/zero/1.0/"), "CC0 1.0");
    }

    #[test]
    fn a_site_is_read_politely_and_its_text_kept() {
        let mut web = Web::default();
        web.put("https://a.org/robots.txt", "text/plain", "User-agent: *\nDisallow: /private/\nCrawl-delay: 7\nSitemap: https://a.org/map.xml\n");
        web.put("https://a.org/map.xml", "application/xml", "<?xml version=\"1.0\"?><urlset><url><loc>https://a.org/two?a=1&amp;b=2</loc></url><url><loc>https://elsewhere.org/x</loc></url></urlset>");
        web.page("https://a.org/", article("Front", "<a href=\"/one#top\">one</a> <a href=\"/private/x\">x</a> <a href=\"https://b.org/\">b</a> <a href=\"/film.mp4\">film</a> <a href=\"/skip\" rel=\"nofollow\">skip</a> <a href=\"/closed\">c</a> <a href=\"/moved\">m</a> <a href=\"/copy\">copy</a>", "", &["Hello."]));
        web.page("https://a.org/one", article("One", "<a rel=\"license\" href=\"https://creativecommons.org/licenses/by/4.0/\">CC</a>", "<meta property=\"article:published_time\" content=\"2025-03-04T10:00:00Z\">", &LOREM));
        web.page("https://a.org/two?a=1&b=2", article("Two", "", "", &[LOREM[1], LOREM[0], LOREM[2], "<dl><dt>Kesi</dt><dd>Tuna lomi.</dd></dl>"]));
        web.page("https://a.org/copy", article("One", "", "", &LOREM));
        web.page("https://a.org/closed", article("Closed", "", "<meta name=\"robots\" content=\"noindex\">", &LOREM));
        web.at.insert("https://a.org/moved".into(), Reply { status: 302, location: "https://b.org/landing".into(), ..Reply::default() });

        let root = root();
        let mut job = Job::default();
        job.start(&["a.org".into()], 50, 0).unwrap();
        web.go(&root, &mut job);
        let got = pages(&root);
        assert_eq!(got.iter().map(|p| p.url.as_str()).collect::<Vec<_>>(), ["https://a.org/one", "https://a.org/two?a=1&b=2"]);
        let one = &got[0];
        assert_eq!((one.title.as_str(), one.date.as_str(), one.licence.as_str(), one.lang.as_str(), one.accessed.as_str()), ("One", "2025-03-04", "CC BY 4.0", "xx", "2026-12-30"));
        assert_eq!(one.paragraphs.iter().filter(|p| LOREM.contains(&p.as_str())).count(), 3, "{:?}", one.paragraphs);
        assert!(got[1].paragraphs.ends_with(&["Kesi".into(), "Tuna lomi.".into()]), "{:?}", got[1].paragraphs);
        assert!(!one.paragraphs.iter().any(|p| p.contains("Home") || p.contains("©")), "{:?}", one.paragraphs);
        // Front is short; /about is not there; /moved left the site; /private is closed.
        assert_eq!(job.left, Left { robots: 1, reserved: 1, short: 1, duplicate: 1, other: 2, failed: 0 });
        assert!(job.ended.contains("every page"), "{}", job.ended);
        for never in ["https://a.org/private/x", "https://b.org/", "https://b.org/landing", "https://elsewhere.org/x", "https://a.org/film.mp4", "https://a.org/skip"] {
            assert_eq!(web.asked_for(never), 0, "{never}");
        }
        assert_eq!(web.asked_for("https://a.org/robots.txt"), 1);
        // The site asked for seven seconds between pages, more than the job did.
        assert!(web.waited.borrow().iter().filter(|d| d.as_secs_f32() > 6.5).count() >= 6);

        // A limit counts the pages of one start, not all it has.
        assert_eq!(job.max_pages, 50);

        // Started again, only the seed and what is new are asked for.
        web.page("https://a.org/", article("Front", "<a href=\"/one\">one</a><a href=\"/three\">three</a>", "", &["Hello."]));
        web.page("https://a.org/three", article("Three", "", "", &[LOREM[2], LOREM[0], LOREM[1]]));
        web.asked.borrow_mut().clear();
        let mut job = Job::load(&root).unwrap();
        job.start(&[], 50, 2).unwrap();
        web.go(&root, &mut job);
        assert_eq!(job.max_pages, 52);
        assert_eq!((job.kept, web.asked_for("https://a.org/one"), web.asked_for("https://a.org/three")), (3, 0, 1));
    }

    #[test]
    fn a_site_that_fails_or_cannot_say_is_left_alone() {
        let mut web = Web::default();
        web.at.insert("https://down.org/robots.txt".into(), Reply { status: 503, ..Reply::default() });
        let links: String = (0..9).map(|i| format!("<a href=\"/p{i}\">p</a>")).collect();
        web.page("https://busy.org/", article("Busy", &links, "", &["Hi."]));
        for i in 0..9 {
            web.at.insert(format!("https://busy.org/p{i}"), Reply { status: 429, ..Reply::default() });
        }
        let root = root();
        let mut job = Job::default();
        job.start(&["down.org".into(), "busy.org".into()], 10, 2).unwrap();
        web.go(&root, &mut job);
        assert_eq!(web.asked_for("https://down.org/"), 0);
        assert_eq!(web.asked.borrow().iter().filter(|u| u.contains("busy.org/p")).count(), GIVE_UP as usize);
        assert!(job.ended.contains("busy.org") && job.ended.contains("down.org") && job.ended.contains("stopped answering"), "{}", job.ended);
        assert!(job.queue.len() >= 9, "what was not read waits for the next start");
    }

    #[test]
    fn old_encodings_feeds_and_torn_lines() {
        let (cyr, _, _) = encoding_rs::WINDOWS_1251.encode("Саха тыла");
        assert_eq!(decode("text/html; charset=windows-1251", &cyr), "Саха тыла");
        let mut page = b"<meta charset=\"windows-1251\">".to_vec();
        page.extend_from_slice(&cyr);
        assert!(decode("text/html", &page).ends_with("Саха тыла"));
        assert_eq!(listed("<rss><channel><link>https://a.org/</link><item><link><![CDATA[https://a.org/1]]></link></item></channel></rss>").unwrap(), ["https://a.org/", "https://a.org/1"]);
        assert_eq!(listed("<feed><entry><link rel=\"alternate\" href=\"https://a.org/2?x=1&amp;y=2\"/></entry></feed>").unwrap(), ["https://a.org/2?x=1&y=2"]);
        assert!(listed("<svg></svg>").is_none());
        let root = root();
        fs::create_dir_all(folder(&root)).unwrap();
        fs::write(folder(&root).join("pages.jsonl"), "{\"url\":\"torn").unwrap();
        keep(&root, &Page { url: "https://a.org/".into(), ..Page::default() }).unwrap();
        assert_eq!(pages(&root).len(), 1);
    }

    #[test]
    fn banners_copies_and_other_languages_are_shown_for_what_they_are() {
        let says = |i: usize| (0..3).map(|k| LOREM[(i + k) % 3].replace("lomi", ["lomi", "lora", "sike", "tamu"][i])).collect::<Vec<_>>();
        let page = |n: usize, extra: &[&str]| Page { url: format!("https://a.org/{n}"), title: format!("P{n}"), paragraphs: says(n).into_iter().chain(["Subscribe to our letter today".to_string()]).chain(extra.iter().map(|s| s.to_string())).collect(), ..Page::default() };
        let foreign = "The committee shall transmit whichever annual budgets the wholly independent chamber has thoroughly deliberated.";
        let mut all: Vec<Page> = (0..4).map(|n| if n == 1 { page(n, &[foreign]) } else { page(n, &[]) }).collect();
        all.push(Page { url: "https://b.org/copy".into(), ..all[0].clone() });
        all.push(Page { url: "https://c.org/en".into(), paragraphs: vec![foreign.into(), foreign.to_uppercase()], ..Page::default() });
        let learned: Vec<String> = (0..60).map(|i| LOREM[i % 3].to_string()).collect();
        let r = review(&all, Model::learn(&learned).as_ref(), &HashSet::from(["https://a.org/2".to_string()]));
        assert!(r.judged);
        let v = &r.pages;
        assert_eq!((v[0].reads, v[0].repeated, v[0].foreign), (Verdict::Yes, 1, 0));
        assert_eq!((v[1].reads, v[1].foreign), (Verdict::Yes, 1));
        assert!(v[2].here && !v[0].here);
        assert_eq!(v[4].like, "https://a.org/0");
        assert_eq!((v[5].reads, v[5].foreign), (Verdict::No, 0));
        assert_eq!(review(&all, None, &HashSet::new()).pages[5].reads, Verdict::Unknown);
    }

    #[test]
    fn chosen_pages_become_texts_that_say_where_they_came_from() {
        let root = root();
        let mut s: Session = None;
        session::create_project(&mut s, root.join("p").to_str().unwrap(), "prs_Ana").unwrap();
        let pages = [
            Page { url: "https://a.org/1".into(), title: "One".into(), author: "Ana".into(), date: "2025-03-04".into(), accessed: "2026-12-30".into(), licence: "CC BY 4.0".into(), paragraphs: LOREM.map(String::from).to_vec(), ..Page::default() },
            Page { url: "https://a.org/2".into(), title: "Two".into(), accessed: "2026-12-30".into(), paragraphs: vec![LOREM[1].into()], ..Page::default() },
            Page { url: "https://a.org/3".into(), title: "Three".into(), paragraphs: vec![LOREM[2].into()], ..Page::default() },
        ];
        let chosen = HashSet::from(["https://a.org/1".to_string(), "https://a.org/2".to_string()]);
        let added = import(&mut s, &pages, None, &chosen).unwrap();
        assert!(added.lines[0].starts_with("2 new texts, 8 sentences"), "{:?}", added.lines);
        assert!(added.lines[1].contains("restricted"), "{:?}", added.lines);
        assert_eq!(sources(&mut s).unwrap(), chosen);
        let p = session::project(&mut s).unwrap();
        let one = added.text.unwrap();
        let meta = p.text_metadata(&one).unwrap();
        for (k, v) in [("licence", "CC BY 4.0"), ("publisher", "a.org"), ("author", "Ana"), ("date", "2025-03-04"), ("genre", "web")] {
            assert!(meta.contains(&(k.into(), v.into())), "{k}: {meta:?}");
        }
        let access: HashMap<String, String> = p.proj.entities_of_kind("text").unwrap().into_iter().map(|t| (p.proj.field_str(&t, "title").unwrap().unwrap(), p.text_access(&t).unwrap())).collect();
        assert_eq!((access["One"].as_str(), access["Two"].as_str()), ("open", "restricted"));
        let again = import(&mut s, &pages, None, &chosen).unwrap();
        assert_eq!(again.lines, ["2 pages were already here, so not added again."]);
    }

    /// The real client, against a server on this computer.
    #[test]
    fn every_request_says_who_asks_and_no_redirect_is_followed_unseen() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let server = std::thread::spawn(move || {
            ["HTTP/1.1 302 Found\r\nLocation: https://b.org/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", "HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nContent-Length: 9\r\nConnection: close\r\n\r\nnot text!", "HTTP/1.1 503 Busy\r\nContent-Type: text/html\r\ntdm-reservation: 1\r\nX-Robots-Tag: NoIndex\r\nContent-Length: 4\r\nConnection: close\r\n\r\nbusy"]
                .map(|answer| {
                    let (mut c, _) = listener.accept().unwrap();
                    let mut asked = [0u8; 2048];
                    let n = c.read(&mut asked).unwrap();
                    c.write_all(answer.as_bytes()).unwrap();
                    String::from_utf8_lossy(&asked[..n]).to_lowercase()
                })
        });
        let moved = get(&format!("{base}/a")).unwrap();
        assert_eq!((moved.status, moved.location.as_str()), (302, "https://b.org/"));
        let film = get(&format!("{base}/b")).unwrap();
        assert_eq!((film.status, film.body.len()), (200, 0));
        let busy = get(&format!("{base}/c")).unwrap();
        assert_eq!((busy.status, busy.reserved, busy.robots_tag.as_str(), busy.body.as_slice()), (503, true, "noindex", b"busy".as_slice()));
        assert!(server.join().unwrap().iter().all(|a| a.contains("user-agent: wugs/") && a.contains("web-gathering.md")));
    }

    /// `WUGS_GATHER=<address> cargo test one_site -- --ignored --nocapture` reads a few pages of a real site.
    #[test]
    #[ignore = "reads a site over the network"]
    fn one_site() {
        let root = root();
        let mut job = Job::default();
        job.start(&[std::env::var("WUGS_GATHER").expect("WUGS_GATHER")], 5, MIN_DELAY).unwrap();
        let wait = |d: Duration| {
            std::thread::sleep(d);
            true
        };
        Run { root: &root, today: "2026-12-30", get: &get, wait: &wait, report: &|j| println!("asked {} kept {} waiting {}", j.asked, j.kept, j.queue.len()) }.go(&mut job).unwrap();
        println!("{} {:?}", job.ended, job.left);
        for p in pages(&root) {
            println!("\n{} | {} | {} | {}\n{}", p.url, p.title, p.date, p.licence, p.paragraphs.join("\n"));
        }
    }
}
