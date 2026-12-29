//! The only ways out to the internet besides LaTeX's own: each reaches nothing but the servers it names, only over https,
//! and says nothing about the project, the person or this computer. The way to Zotero, below, never leaves this computer.
use reqwest::{header::{HeaderMap, HeaderValue, ACCEPT, ACCEPT_LANGUAGE}, redirect::Policy, Client, Url};
use std::time::Duration;

const MAX: usize = 2 << 20;

fn allowed(u: &Url, hosts: &[&str]) -> bool { u.scheme() == "https" && u.host_str().is_some_and(|h| hosts.contains(&h)) && u.port().is_none() && u.username().is_empty() }
/// A connection that lets itself be sent on to these servers, and to no other.
pub fn closed(hosts: &'static [&'static str]) -> reqwest::Result<Client> {
    Client::builder().https_only(true).user_agent("LaTeX-Editor").referer(false).default_headers(HeaderMap::from_iter([(ACCEPT_LANGUAGE, HeaderValue::from_static("en"))]))
        .redirect(Policy::custom(move |a| if a.previous().len() < 10 && allowed(a.url(), hosts) { a.follow() } else { a.error("not allowed") })).build()
}

/// A DOI, or an ISBN with 13 digits and the right check digit. Nothing else can go out.
fn good(kind: &str, x: &str) -> bool {
    if kind == "isbn" { return x.len() == 13 && (x.starts_with("978") || x.starts_with("979")) && x.bytes().all(|b| b.is_ascii_digit()) && x.bytes().enumerate().map(|(i, b)| (b - b'0') as u32 * if i % 2 == 1 { 3 } else { 1 }).sum::<u32>() % 10 == 0 }
    let Some((a, b)) = x.strip_prefix("10.").and_then(|x| x.split_once('/')) else { return false };
    kind == "doi" && (4..=9).contains(&a.len()) && a.bytes().all(|c| c.is_ascii_digit()) && !b.is_empty() && x.chars().count() <= 300 && !b.chars().any(|c| c.is_whitespace() || c.is_control() || "\"<>{}\\^`|".contains(c))
}
fn escaped(x: &str) -> String { x.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect() }
fn address(catalogue: &str, value: &str) -> Option<String> {
    let (kind, url) = match catalogue {
        "crossref" => ("doi", format!("https://api.crossref.org/works/{}", escaped(value))),
        "datacite" => ("doi", format!("https://api.datacite.org/dois/{}", escaped(value))),
        "openlibrary" => ("isbn", format!("https://openlibrary.org/api/books?bibkeys=ISBN:{value}&format=json&jscmd=data")),
        "dnb" => ("isbn", format!("https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&query=num%3D{value}&recordSchema=MARC21-xml&maximumRecords=5")),
        _ => return None,
    };
    good(kind, value).then_some(url)
}
/// Asks one catalogue about one number. The answer as text, or nothing when it does not know the number.
pub async fn ask(catalogue: &str, value: &str) -> Result<Option<String>, &'static str> {
    let url = address(catalogue, value).ok_or("bad request")?;
    let client = closed(&[]).map_err(|_| "other")?;
    let kind = if catalogue == "dnb" { "application/xml" } else { "application/json" };
    for again in [true, false] {
        let mut r = client.get(&url).header(ACCEPT, kind).timeout(Duration::from_secs(15)).send().await.map_err(|_| "offline")?;
        match r.status().as_u16() {
            404 => return Ok(None),
            429 | 503 if again => { tokio::time::sleep(Duration::from_millis(2500)).await; continue }
            429 | 503 => return Err("busy"),
            200..=299 => {}
            _ => return Err("other"),
        }
        let mut out = vec![];
        while let Some(part) = r.chunk().await.map_err(|_| "offline")? { out.extend_from_slice(&part); if out.len() > MAX { return Err("other") } }
        return Ok(Some(String::from_utf8_lossy(&out).into_owned()));
    }
    Err("busy")
}

// ---- Zotero, only on this computer and only to read
/// How many entries one answer holds. Zotero itself would send everything at once.
const PAGE: u32 = 500;
const BIG: usize = 48 << 20;
#[derive(serde::Deserialize)]
pub struct Wish { what: String, group: Option<u32>, collection: Option<String>, #[serde(default)] keys: Vec<String>, form: Option<String>, #[serde(default)] start: u32 }
#[derive(serde::Serialize, Debug)]
pub struct Said { body: String, total: Option<u64> }

/// The way to one of the few lists Blattwerk needs. Nothing the page says gets in without being looked at.
fn way(w: &Wish) -> Option<String> {
    let mark = |k: &String| k.len() == 8 && k.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
    let form = match w.form.as_deref() { None => "", Some("biblatex") => ",biblatex", Some("bibtex") => ",bibtex", _ => return None };
    if !w.keys.iter().chain(&w.collection).all(mark) || w.keys.len() > 50 || (w.what != "items" && !(w.keys.is_empty() && w.collection.is_none() && form.is_empty())) { return None }
    let whose = w.group.map_or("users/0".into(), |g| format!("groups/{g}"));
    let from = format!("limit={PAGE}&start={}", w.start);
    Some(match (w.what.as_str(), &w.collection) {
        ("groups", _) if w.group.is_none() => format!("/api/users/0/groups?{from}"),
        ("collections", _) => format!("/api/{whose}/collections?{from}"),
        // Only the first one, to see whose library this is.
        ("one", _) => format!("/api/{whose}/items/top?limit=1&include=data"),
        // In the order they were added, so that a new one never moves the others to another page. Without “/top” files and notes of the entries would come along.
        ("items", None) if !w.keys.is_empty() => format!("/api/{whose}/items/top?{from}&sort=dateAdded&direction=asc&include=data{form}&itemKey={}", w.keys.join(",")),
        ("items", None) => format!("/api/{whose}/items/top?{from}&sort=dateAdded&direction=asc&include=data"),
        ("items", Some(c)) => format!("/api/{whose}/collections/{c}/items/top?{from}&sort=dateAdded&direction=asc&include=data"),
        _ => return None,
    })
}
/// Whether Zotero stands where it usually does. On Linux it has no such place.
fn installed() -> bool {
    let at = |root: Option<std::ffi::OsString>, name: &str| root.is_some_and(|r| std::path::Path::new(&r).join(name).exists());
    if cfg!(target_os = "macos") { at(Some("/Applications".into()), "Zotero.app") || at(std::env::var_os("HOME"), "Applications/Zotero.app") }
    else if cfg!(windows) { at(std::env::var_os("ProgramFiles"), "Zotero") || at(std::env::var_os("ProgramFiles(x86)"), "Zotero") } else { true }
}
/// Asks the Zotero on this computer. Always GET, never through a proxy, never sent on to another address.
pub async fn zotero(port: u16, w: &Wish) -> Result<Said, &'static str> {
    let url = format!("http://127.0.0.1:{port}{}", way(w).ok_or("bad request")?);
    let client = Client::builder().no_proxy().redirect(Policy::none()).referer(false).user_agent("Blattwerk").connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(60)).build().map_err(|_| "strange")?;
    let why = |e: reqwest::Error| if e.is_timeout() { "slow" } else if e.is_connect() { if installed() { "closed" } else { "none" } } else { "cut" };
    let mut r = client.get(&url).header("Zotero-API-Version", "3").header(ACCEPT, "application/json").send().await.map_err(why)?;
    let head = |n: &str| r.headers().get(n).and_then(|v| v.to_str().ok()).map(str::to_owned);
    // Any program can sit at this port. Zotero names its version with every answer.
    let (Some(version), api) = (head("X-Zotero-Version"), head("Zotero-API-Version")) else { return Err("strange") };
    let total = head("Total-Results").and_then(|n| n.parse().ok());
    if api.is_none() { return Err(if version.split('.').next().and_then(|n| n.parse::<u32>().ok()).is_some_and(|n| n < 7) { "old" } else if r.status() == 500 { "bad" } else { "strange" }) }
    match r.status().as_u16() { 200 => {} 403 => return Err("off"), 404 => return Err("missing"), _ => return Err("bad") }
    let mut out = vec![];
    while let Some(part) = r.chunk().await.map_err(|e| if e.is_timeout() { "slow" } else { "cut" })? { out.extend_from_slice(&part); if out.len() > BIG { return Err("big") } }
    Ok(Said { body: String::from_utf8(out).map_err(|_| "bad")?, total })
}

#[test]
fn zotero_is_only_read_and_only_here() {
    use std::{io::{Read, Write}, net::TcpListener};
    let wish = |x: serde_json::Value| serde_json::from_value::<Wish>(x).unwrap();
    let items = serde_json::json!({ "what": "items" });
    for bad in [serde_json::json!({ "what": "../x" }), serde_json::json!({ "what": "items", "keys": ["../../x"] }), serde_json::json!({ "what": "items", "collection": "a?b=cdef" }), serde_json::json!({ "what": "items", "keys": ["ABCDEFGH"], "form": "bib&x=1" }), serde_json::json!({ "what": "items", "keys": vec!["ABCDEFGH"; 51] }), serde_json::json!({ "what": "groups", "group": 5 })] { assert_eq!(way(&wish(bad.clone())), None, "{bad}") }
    assert_eq!(way(&wish(serde_json::json!({ "what": "items", "group": 7, "keys": ["ABCDEFGH", "ABCD2345"], "form": "bibtex", "start": 500 }))).unwrap(), "/api/groups/7/items/top?limit=500&start=500&sort=dateAdded&direction=asc&include=data,bibtex&itemKey=ABCDEFGH,ABCD2345");
    // One answer for each case, from a program that takes the place of Zotero.
    let ask = |answer: Vec<u8>, w: Wish| {
        let l = TcpListener::bind("127.0.0.1:0").unwrap(); let port = l.local_addr().unwrap().port();
        let heard = std::thread::spawn(move || { let (mut s, _) = l.accept().unwrap(); let mut b = [0; 4096]; let n = s.read(&mut b).unwrap(); let _ = s.write_all(&answer); drop(s); l.set_nonblocking(true).unwrap(); std::thread::sleep(Duration::from_millis(100)); (String::from_utf8_lossy(&b[..n]).into_owned(), l.accept().is_ok()) });
        let got = tauri::async_runtime::block_on(zotero(port, &w)); let (said, again) = heard.join().unwrap(); (got, said, again)
    };
    let http = |status: &str, more: &str, body: &str| format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\n{more}\r\n{body}", body.len()).into_bytes();
    let own = "X-Zotero-Version: 8.0.1\r\nZotero-API-Version: 3\r\nTotal-Results: 2\r\n";
    // Zotero speaks HTTP/1.0 and does not say how long its answer is.
    let (got, said, _) = ask(format!("HTTP/1.0 200 OK\r\n{own}\r\n[]").into_bytes(), wish(items.clone())); let got = got.unwrap(); assert_eq!((got.body.as_str(), got.total), ("[]", Some(2)));
    assert!(said.starts_with("GET /api/users/0/items/top?") && said.to_lowercase().contains("host: 127.0.0.1:") && !said.contains("Mozilla"), "{said}");
    let (got, _, again) = ask(http("302 Found", &format!("{own}Location: /api/users/0/items\r\n"), ""), wish(items.clone())); assert_eq!((got.unwrap_err(), again), ("bad", false));
    for (answer, why) in [(http("403 Forbidden", own, ""), "off"), (http("404 Not Found", own, ""), "missing"), (http("404 Not Found", "X-Zotero-Version: 6.0.37\r\n", ""), "old"), (http("200 OK", "", "[]"), "strange"), (http("500 X", "X-Zotero-Version: 10.0.10\r\n", ""), "bad"), (b"hello\r\n\r\n".to_vec(), "cut"),
        (format!("HTTP/1.1 200 OK\r\nContent-Length: 500\r\n{own}\r\n[{{").into_bytes(), "cut"), (format!("HTTP/1.1 200 OK\r\n{own}\r\n{}", " ".repeat(BIG + 9)).into_bytes(), "big")] { assert_eq!(ask(answer, wish(items.clone())).0.unwrap_err(), why) }
    let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port(); assert!(matches!(tauri::async_runtime::block_on(zotero(free, &wish(items))).unwrap_err(), "closed" | "none"));
}

#[test]
fn only_numbers_go_out() {
    const CATALOGUES: &[&str] = &["api.crossref.org", "api.datacite.org", "services.dnb.de", "openlibrary.org"];

    for (kind, x) in [("doi", "10.1000/xyz123"), ("doi", "10.1002/(SICI)1097-4571(199806)49:8<693::AID>3.0.CO;2-O"), ("doi", "../x"), ("doi", "10.1000/a b"), ("doi", "10.1/x"), ("doi", "10.1000/"), ("isbn", "9783161484100"), ("isbn", "9783161484101"), ("isbn", "978316148410"), ("other", "9783161484100")] {
        assert_eq!(good(kind, x), matches!(x, "10.1000/xyz123") || (kind, x) == ("isbn", "9783161484100"), "{kind} {x}");
    }
    for c in ["crossref", "datacite"] { let u = Url::parse(&address(c, "10.1000/../a?b#c@d").unwrap()).unwrap(); assert!(allowed(&u, CATALOGUES) && u.query().is_none() && u.fragment().is_none() && u.path().ends_with("/10.1000%2F..%2Fa%3Fb%23c%40d"), "{u}") }
    for c in ["dnb", "openlibrary"] { assert!(allowed(&Url::parse(&address(c, "9783161484100").unwrap()).unwrap(), CATALOGUES) && address(c, "10.1000/x").is_none()) }
    for bad in ["http://openlibrary.org/", "https://openlibrary.org.evil.com/", "https://openlibrary.org:8443/", "https://x@openlibrary.org/", "https://evil.com/"] { assert!(!allowed(&Url::parse(bad).unwrap(), CATALOGUES), "{bad}") }
}
