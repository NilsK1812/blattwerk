//! The only ways out to the internet besides LaTeX's own, like electron/lookup.ts: each reaches nothing but the servers it names, only over https,
//! and says nothing about the project, the person or this computer.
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
