

est-ce qu'il y a une commande powershell pour publier une nouvelle version ?

Oui : release.ps1.


Le script fait ceci :

- Il exige un arbre Git propre (sauf avec -Force) et un tag inexistant.
- Il lance npm run build et cargo test.
- Il met à jour la version dans package.json, tauri.conf.json et Cargo.toml.
- Il commit chore(release): vX.Y.Z, crée le tag vX.Y.Z et pousse le tout.
- Le push du tag déclenche le workflow release.yml (build, NSIS signé, latest.json).
- -Watch suit le run GitHub Actions.
Limite : la version doit changer. Si package.json est déjà à la version demandée, le commit échoue.


