# NOVA AVATAR

A mobile-first 3D talking avatar experience built with Three.js and the browser SpeechSynthesis / SpeechRecognition APIs.

## Features
- Three.js FaceCap model with ARKit blendshape facial controls.
- Browser-native speech output with voice selection.
- Word-boundary callbacks drive estimated viseme sequences for mouth movement.
- Microphone transcription where the browser supports Web Speech Recognition.
- Drag-to-rotate avatar, responsive mobile layout, reduced-motion support.

## Lip-sync notes
This build improves mouth timing by using speech synthesis word-boundary events and mapping the active word into approximate mouth shapes (visemes). Browser speech synthesis does not expose reliable phoneme-level timing in every browser, so this is an approximation rather than guaranteed frame-accurate phoneme sync. For true phoneme/viseme timestamps, integrate a speech service that emits viseme events (for example, Azure Speech SDK) and map those timestamps to the FaceCap blendshapes.

## Run / deploy
This is a static site. Deploy the repository root to Vercel with no build command and the root directory set to `./`.

The 3D model and Three.js modules load from public CDNs, so the browser needs an internet connection.
