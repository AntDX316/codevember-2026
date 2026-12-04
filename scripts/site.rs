use serde_json::Value;
use std::{
    collections::{BTreeMap, HashSet},
    env, fs, io,
    path::{Path, PathBuf},
    time::Duration,
};
use tower_http::services::{ServeDir, ServeFile};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
fn files(dir: &Path) -> io::Result<Vec<PathBuf>> {
    let mut paths = fs::read_dir(dir)?
        .map(|e| e.map(|v| v.path()))
        .collect::<io::Result<Vec<_>>>()?;
    paths.sort_by(|a, b| a.file_name().cmp(&b.file_name()));
    Ok(paths)
}
fn posters() -> Result<()> {
    let mut names = Vec::new();
    for path in files(Path::new("public/hub"))? {
        if let Some(stem) = path
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| name.strip_suffix(".jpg"))
        {
            names.push(stem.to_owned());
        }
    }
    let dest = Path::new("shared/hub/posters.json");
    let json = serde_json::to_string_pretty(&names)? + "\n";
    if fs::read_to_string(dest).ok().as_deref() != Some(&json) {
        fs::write(dest, json)?;
    }
    Ok(())
}

fn production_packages() -> Result<BTreeMap<(String, String), PathBuf>> {
    let root = env::current_dir()?;
    let mut pending = vec![(root.clone(), true)];
    let mut visited = HashSet::new();
    let mut packages = BTreeMap::new();
    while let Some((dir, is_root)) = pending.pop() {
        if !visited.insert(dir.canonicalize()?) {
            continue;
        }
        let metadata = dir.join("package.json");
        let pkg: Value = serde_json::from_slice(&fs::read(&metadata)?)?;
        if !is_root {
            let name = pkg["name"].as_str().ok_or("Missing package name")?;
            let version = pkg["version"].as_str().ok_or("Missing package version")?;
            packages
                .entry((name.to_owned(), version.to_owned()))
                .or_insert(dir.clone());
        }
        for key in ["dependencies", "optionalDependencies", "peerDependencies"] {
            if let Some(entries) = pkg[key].as_object() {
                for name in entries.keys() {
                    if let Some(found) = dir
                        .ancestors()
                        .take_while(|dir| dir.starts_with(&root))
                        .map(|parent| parent.join("node_modules").join(name))
                        .find(|dir| dir.join("package.json").is_file())
                    {
                        pending.push((found, false));
                    }
                }
            }
        }
    }
    Ok(packages)
}

fn notices() -> Result<()> {
    let mut sections = Vec::new();
    for ((name, version), dir) in production_packages()? {
        let license = files(&dir)?.into_iter().find(|p| {
            let name = p
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase();
            ["license", "licence", "copying", "notice"]
                .iter()
                .any(|prefix| name.starts_with(prefix))
        });
        let text = match license {
            Some(p) => fs::read_to_string(&p)?.trim().to_owned(),
            None => {
                let pkg: Value = serde_json::from_slice(&fs::read(dir.join("package.json"))?)?;
                format!(
                    "Licensed under {}.",
                    pkg["license"]
                        .as_str()
                        .unwrap_or("the terms in the package's repository")
                )
            }
        };
        sections.push(format!("{name} {version}\n\n{text}"));
    }
    for path in files(Path::new("licenses"))? {
        let name = path
            .file_name()
            .ok_or("Invalid font license")?
            .to_str()
            .ok_or("Invalid license filename")?;
        let name = name.strip_prefix("OFL-").unwrap_or(name);
        let name = name.strip_suffix(".txt").unwrap_or(name);
        sections.push(format!(
            "{name} font\n\n{}",
            fs::read_to_string(&path)?.trim()
        ));
    }
    let body = sections.join(&format!("\n\n{}\n\n", "-".repeat(72)));
    fs::write(
        "public/THIRD_PARTY_NOTICES.txt",
        format!(
            "Third-party software and fonts in this site. See CREDITS.md in the repository for scans and techniques.\n\n{body}\n"
        ),
    )?;
    println!("Wrote notices for {} packages and fonts.", sections.len());
    Ok(())
}
async fn serve() -> Result<()> {
    if !Path::new("out/index.html").is_file() {
        return Err("Run deno task build before starting the preview".into());
    }
    let mut port = env::var("PORT").unwrap_or_else(|_| "3000".into());
    let mut args = env::args().skip(2);
    while let Some(flag) = args.next() {
        match flag.as_str() {
            "--listen" | "-l" | "--port" => port = args.next().ok_or("Missing port")?,
            _ => return Err(format!("Unknown argument {flag}").into()),
        }
    }
    let addr = if port.contains(':') {
        port.trim_start_matches("tcp://").to_owned()
    } else {
        format!("0.0.0.0:{port}")
    };
    let listener = tokio::net::TcpListener::bind(addr).await?;
    let files = ServeDir::new("out").not_found_service(ServeFile::new("out/404.html"));
    println!("Serving Codevember on {}", listener.local_addr()?);
    axum::serve(listener, axum::Router::new().fallback_service(files)).await?;
    Ok(())
}
fn next() -> tokio::process::Command {
    let mut command = tokio::process::Command::new("deno");
    command.args([
        "run",
        "-A",
        "--node-modules-dir=manual",
        "--frozen",
        "node_modules/next/dist/bin/next",
    ]);
    command.kill_on_drop(true);
    command
}

async fn build() -> Result<()> {
    posters()?;
    notices()?;
    let status = next()
        .arg("build")
        .args(env::args_os().skip(2))
        .status()
        .await?;
    if !status.success() {
        return Err("Next static export failed".into());
    }
    Ok(())
}

async fn develop() -> Result<()> {
    posters()?;
    let mut next = next().arg("dev").args(env::args_os().skip(2)).spawn()?;
    let mut refresh = tokio::time::interval(Duration::from_secs(1));
    loop {
        tokio::select! {
            status = next.wait() => {
                return if status?.success() {
                    Ok(())
                } else {
                    Err("Next development server exited unsuccessfully".into())
                };
            }
            signal = tokio::signal::ctrl_c() => {
                signal?;
                return Ok(());
            }
            _ = refresh.tick() => posters()?,
        }
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    match env::args().nth(1).as_deref() {
        Some("build") => build().await,
        Some("dev") => develop().await,
        Some("serve") => serve().await,
        Some("notices") => notices(),
        Some("posters") => posters(),
        Some("prepare") => {
            posters()?;
            notices()
        }
        _ => Err("Use build, dev, prepare, posters, notices or serve".into()),
    }
}
