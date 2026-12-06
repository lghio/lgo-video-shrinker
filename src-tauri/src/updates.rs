//! Lecture des informations de la dernière version publiée (`latest.json` des GitHub Releases).
//!
//! Le plugin `tauri-plugin-updater` ne renvoie rien quand l'application est à jour : cette commande
//! permet à l'écran « Vérifier les mises à jour » d'afficher la dernière version et sa date.
//! Lecture seule d'un fichier public : aucun secret ni clé de signature n'est manipulé.

use serde::{Deserialize, Serialize};
use std::time::Duration;

pub const LATEST_RELEASE_URL: &str =
    "https://github.com/lghio/lgo-video-shrinker/releases/latest/download/latest.json";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
/// Garde-fou : `latest.json` contient quelques Ko ; on refuse toute réponse démesurée.
const MAX_BODY_BYTES: usize = 1024 * 1024;

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct LatestReleaseInfo {
    pub version: String,
    pub pub_date: Option<String>,
    pub notes: Option<String>,
}

#[derive(Deserialize)]
struct LatestJson {
    version: Option<String>,
    #[serde(default)]
    pub_date: Option<String>,
    #[serde(default)]
    notes: Option<String>,
}

fn non_empty(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// Analyse le contenu JSON de `latest.json` (testable sans réseau).
/// Le préfixe `v` éventuel de la version est retiré (`v2.1.0` -> `2.1.0`).
pub fn parse_latest_release_json(body: &str) -> Result<LatestReleaseInfo, String> {
    let parsed: LatestJson = serde_json::from_str(body).map_err(|e| {
        format!(
            "Réponse de mise à jour invalide (JSON illisible) : {}",
            e
        )
    })?;

    let version = non_empty(parsed.version)
        .map(|v| v.trim_start_matches(['v', 'V']).to_string())
        .filter(|v| !v.is_empty())
        .ok_or_else(|| "Réponse de mise à jour invalide : version manquante.".to_string())?;

    Ok(LatestReleaseInfo {
        version,
        pub_date: non_empty(parsed.pub_date),
        notes: non_empty(parsed.notes),
    })
}

async fn fetch_latest_release_body() -> Result<String, String> {
    // reqwest est compilé sans fournisseur crypto par défaut : on installe `ring` (comme le plugin updater).
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }

    let client = reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .redirect(reqwest::redirect::Policy::limited(10))
        .user_agent(concat!("lgo-video-shrinker/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("Impossible d'initialiser la vérification des mises à jour : {}", e))?;

    let response = client.get(LATEST_RELEASE_URL).send().await.map_err(|e| {
        if e.is_timeout() {
            "Délai dépassé lors de la vérification des mises à jour. Réessayez plus tard.".to_string()
        } else if e.is_connect() {
            "Impossible de joindre GitHub : vérifiez votre connexion Internet.".to_string()
        } else {
            format!("Impossible de vérifier les mises à jour : {}", e)
        }
    })?;

    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "Le serveur de mises à jour a répondu avec une erreur (HTTP {}).",
            status.as_u16()
        ));
    }

    if response
        .content_length()
        .map_or(false, |len| len as usize > MAX_BODY_BYTES)
    {
        return Err("Réponse de mise à jour trop volumineuse.".to_string());
    }

    let body = response
        .text()
        .await
        .map_err(|e| format!("Lecture de la réponse de mise à jour impossible : {}", e))?;

    if body.len() > MAX_BODY_BYTES {
        return Err("Réponse de mise à jour trop volumineuse.".to_string());
    }
    Ok(body)
}

/// Lit `latest.json` (dernière release GitHub) et renvoie `{ version, pub_date, notes }`.
#[tauri::command]
pub async fn get_latest_release_info() -> Result<LatestReleaseInfo, String> {
    let body = fetch_latest_release_body().await?;
    parse_latest_release_json(&body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_full_latest_json() {
        let json = r#"{
            "version": "2.1.0",
            "notes": "Corrections diverses",
            "pub_date": "2026-05-01T10:00:00Z",
            "platforms": { "windows-x86_64": { "signature": "xxx", "url": "https://example.invalid/a.exe" } }
        }"#;
        let info = parse_latest_release_json(json).unwrap();
        assert_eq!(info.version, "2.1.0");
        assert_eq!(info.pub_date.as_deref(), Some("2026-05-01T10:00:00Z"));
        assert_eq!(info.notes.as_deref(), Some("Corrections diverses"));
    }

    #[test]
    fn parses_minimal_latest_json_and_strips_v_prefix() {
        let info = parse_latest_release_json(r#"{"version":"v3.0.0"}"#).unwrap();
        assert_eq!(info.version, "3.0.0");
        assert_eq!(info.pub_date, None);
        assert_eq!(info.notes, None);
    }

    #[test]
    fn empty_optional_fields_become_none() {
        let info =
            parse_latest_release_json(r#"{"version":"1.0.0","notes":"  ","pub_date":""}"#).unwrap();
        assert_eq!(info.notes, None);
        assert_eq!(info.pub_date, None);
    }

    #[test]
    fn rejects_invalid_json_or_missing_version() {
        assert!(parse_latest_release_json("<html>404</html>")
            .unwrap_err()
            .contains("invalide"));
        assert!(parse_latest_release_json(r#"{"notes":"x"}"#)
            .unwrap_err()
            .contains("version manquante"));
        assert!(parse_latest_release_json(r#"{"version":"  "}"#).is_err());
        assert!(parse_latest_release_json(r#"{"version":"v"}"#).is_err());
    }
}
