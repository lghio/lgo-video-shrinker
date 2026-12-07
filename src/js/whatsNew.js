// Contenu de l'écran « Nouveautés » : texte marketing, sans jargon, une entrée par version publiée.
// À maintenir à la main (CHANGELOG.md reste le journal technique pour les développeurs).
// Ordre : version la plus récente en premier. Chaque texte existe en EN et FR.

export const WHATS_NEW = [
    {
        version: '3.1.3',
        date: '2026-12-07',
        title: {
            en: 'Choose which folders to skip',
            fr: 'Choisissez les dossiers à ignorer',
        },
        items: [
            {
                icon: '🗑️',
                en: 'The Windows Recycle Bin is now skipped by default on every drive. You can change this in Settings.',
                fr: 'La corbeille Windows est désormais ignorée par défaut sur tous les disques. Vous pouvez modifier ce choix dans les Paramètres.',
            },
            {
                icon: '📁',
                en: 'Add your own excluded folders in Settings. Their subfolders are skipped too, and your choices are remembered.',
                fr: 'Ajoutez vos propres dossiers exclus dans les Paramètres. Leurs sous-dossiers sont également ignorés et vos choix sont mémorisés.',
            },
        ],
    },
    {
        version: '3.1.2',
        date: '2026-12-06',
        title: {
            en: 'Preview any video in the cutter',
            fr: 'Aperçu de toutes vos vidéos dans l\'outil de coupe',
        },
        items: [
            {
                icon: '🖼️',
                en: 'Videos that could not be previewed before (for example H.265 / HEVC files) now show their picture while you move the cursor, so you can still find the exact cut point.',
                fr: 'Les vidéos qui ne s\'affichaient pas avant (par exemple les fichiers H.265 / HEVC) montrent maintenant leur image quand vous déplacez le curseur, pour trouver quand même le point de coupe exact.',
            },
        ],
    },
    {
        version: '3.1.1',
        date: '2026-12-06',
        title: {
            en: 'Find the perfect cut point, frame by frame',
            fr: 'Trouvez le point de coupe parfait, image par image',
        },
        items: [
            {
                icon: '🎬',
                en: 'Cut a video like in VLC: drag along the timeline and the picture follows in real time, so you can spot exactly where to cut.',
                fr: 'Coupez une vidéo comme dans VLC : faites glisser le curseur sur la timeline et l\'image suit en direct, pour repérer précisément où couper.',
            },
            {
                icon: '🔖',
                en: 'Drag the start or end marker and instantly see the exact frame where your cut begins or ends.',
                fr: 'Déplacez le marqueur de début ou de fin et voyez aussitôt l\'image exacte où votre coupe commence ou se termine.',
            },
            {
                icon: '👀',
                en: 'A clearer playback marker (black arrow and line), visible as soon as you open a video.',
                fr: 'Un repère de lecture plus clair (flèche et ligne noires), visible dès l\'ouverture d\'une vidéo.',
            },
        ],
    },
    {
        version: '3.1.0',
        date: '2026-12-06',
        title: {
            en: 'Small fixes for a smoother day-to-day',
            fr: 'Des petites corrections pour un usage plus fluide',
        },
        items: [
            {
                icon: '📂',
                en: '“Show in Explorer” now opens the right folder and highlights your video.',
                fr: '« Afficher dans l\'Explorateur » ouvre maintenant le bon dossier et met votre vidéo en évidence.',
            },
            {
                icon: '🔍',
                en: 'No more error message at the end of a search: the number of videos found now displays correctly.',
                fr: 'Plus de message d\'erreur à la fin d\'une recherche : le nombre de vidéos trouvées s\'affiche correctement.',
            },
            {
                icon: '📰',
                en: 'A friendlier “What\'s new” page, written for everyone (you\'re reading it right now!).',
                fr: 'Une page « Nouveautés » plus accueillante, écrite pour tout le monde (vous êtes en train de la lire !).',
            },
        ],
    },
    {
        version: '3.0.0',
        date: '2026-12-06',
        title: {
            en: 'A fresh new look, and a brand-new video cutter',
            fr: 'Un tout nouveau look, et un nouvel outil pour couper vos vidéos',
        },
        items: [
            {
                icon: '🎨',
                en: 'A cleaner, easier-to-read design: a simple menu on the left, a clear list of your videos, and colours that are comfortable for everyone.',
                fr: 'Un design plus clair et plus lisible : un menu simple à gauche, une liste de vos vidéos bien nette, et des couleurs confortables pour tout le monde.',
            },
            {
                icon: '✂️',
                en: 'Cut a video without losing any quality. Pick where it starts and where it ends, and get a trimmed copy in seconds. Your original is never touched.',
                fr: 'Coupez une vidéo sans perdre en qualité. Choisissez le début et la fin, et obtenez une copie raccourcie en quelques secondes. Votre original n\'est jamais modifié.',
            },
            {
                icon: '🎛️',
                en: 'Choose how much to shrink: create your own presets (fast, balanced, smallest file…) and pick the one you want for each batch.',
                fr: 'Choisissez à quel point réduire : créez vos propres réglages (rapide, équilibré, fichier le plus petit…) et sélectionnez celui que vous voulez pour chaque lot.',
            },
            {
                icon: '🛡️',
                en: 'Even safer clean-up: before any original goes to the Recycle Bin, you see the full list and confirm. Nothing is ever deleted for good.',
                fr: 'Un nettoyage encore plus sûr : avant d\'envoyer un original à la corbeille, vous voyez la liste complète et vous confirmez. Rien n\'est jamais supprimé définitivement.',
            },
            {
                icon: '🌍',
                en: 'Available in English and French. Switch language at any time in Settings.',
                fr: 'Disponible en français et en anglais. Changez de langue à tout moment dans les Paramètres.',
            },
        ],
    },
    {
        version: '2.0.0',
        date: '2026-11-15',
        title: {
            en: 'Faster, smarter, and compatible with more videos',
            fr: 'Plus rapide, plus malin, et compatible avec plus de vidéos',
        },
        items: [
            {
                icon: '🎞️',
                en: 'Works with more types of videos: MP4, MOV, MKV, AVI and WebM.',
                fr: 'Fonctionne avec plus de types de vidéos : MP4, MOV, MKV, AVI et WebM.',
            },
            {
                icon: '🚀',
                en: 'Makes the most of your graphics card (NVIDIA, Intel or AMD) to shrink your videos much faster.',
                fr: 'Profite à fond de votre carte graphique (NVIDIA, Intel ou AMD) pour réduire vos vidéos beaucoup plus vite.',
            },
            {
                icon: '📦',
                en: 'Even smaller files thanks to the modern H.265 format.',
                fr: 'Des fichiers encore plus petits grâce au format moderne H.265.',
            },
            {
                icon: '🧠',
                en: 'Smart enough to skip videos that wouldn\'t get any smaller, so you never end up with a bigger file.',
                fr: 'Assez malin pour ignorer les vidéos qui ne rétréciraient pas, pour ne jamais obtenir un fichier plus gros.',
            },
            {
                icon: '⏱️',
                en: 'See how fast it\'s going and how much time is left. Progress also shows on the taskbar, and you get a notification when everything is done.',
                fr: 'Voyez la vitesse et le temps restant. La progression s\'affiche aussi dans la barre des tâches, et vous êtes prévenu quand tout est terminé.',
            },
            {
                icon: '💾',
                en: 'A running total of the disk space you\'ve saved on your PC.',
                fr: 'Un compteur de tout l\'espace disque que vous avez gagné sur votre PC.',
            },
            {
                icon: '☁️',
                en: 'Videos stored only in OneDrive are detected and are not downloaded by mistake.',
                fr: 'Les vidéos stockées uniquement sur OneDrive sont repérées et ne sont pas téléchargées par erreur.',
            },
            {
                icon: '🔎',
                en: 'Search, filter and sort your list to find a video in a snap.',
                fr: 'Recherchez, filtrez et triez votre liste pour retrouver une vidéo en un clin d\'œil.',
            },
            {
                icon: '📅',
                en: 'Your videos keep their original dates and their sound quality.',
                fr: 'Vos vidéos gardent leurs dates d\'origine et la qualité de leur son.',
            },
        ],
    },
    {
        version: '1.1.0',
        date: '2026-11-15',
        title: {
            en: 'The app remembers your habits',
            fr: 'L\'application se souvient de vos habitudes',
        },
        items: [
            {
                icon: '📁',
                en: 'Remembers your last folders, and you can simply drag a folder into the window.',
                fr: 'Se souvient de vos derniers dossiers, et vous pouvez simplement glisser un dossier dans la fenêtre.',
            },
            {
                icon: '✅',
                en: 'Videos you have already shrunk no longer show up again, and you can see how much space you saved.',
                fr: 'Les vidéos déjà réduites n\'apparaissent plus, et vous voyez combien d\'espace vous avez gagné.',
            },
            {
                icon: '🎚️',
                en: 'Pick the quality once for the whole batch.',
                fr: 'Choisissez la qualité une seule fois pour tout le lot.',
            },
            {
                icon: '✏️',
                en: 'Optionally give the shrunk video the original\'s name once the original is in the Recycle Bin.',
                fr: 'Si vous le souhaitez, la vidéo réduite reprend le nom de l\'original une fois celui-ci mis à la corbeille.',
            },
        ],
    },
    {
        version: '1.0.0',
        date: '2026-11-15',
        title: {
            en: 'First release',
            fr: 'Première version',
        },
        items: [
            {
                icon: '🔍',
                en: 'Find the biggest videos in your folders in one click.',
                fr: 'Repérez les vidéos les plus volumineuses de vos dossiers en un clic.',
            },
            {
                icon: '🗜️',
                en: 'Shrink them to free up disk space while keeping them looking great.',
                fr: 'Réduisez-les pour libérer de l\'espace disque tout en gardant une belle image.',
            },
            {
                icon: '♻️',
                en: 'Originals go to the Windows Recycle Bin, so you can always get them back.',
                fr: 'Les originaux vont dans la corbeille Windows : vous pouvez toujours les récupérer.',
            },
            {
                icon: '🔄',
                en: 'The app updates itself automatically.',
                fr: 'L\'application se met à jour toute seule.',
            },
        ],
    },
];
