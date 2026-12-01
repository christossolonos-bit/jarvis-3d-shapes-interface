import {
  FaceLandmarker,
  FilesetResolver,
  HandLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision'
import type { HandSample, Vec3 } from './hand-space'
import type { AssetUrls, FaceBox, Point } from './types'

export type TrackedHand = HandSample & {
  landmarks: Point[]
}

export type VisionFrame = {
  face: FaceBox | null
  hands: TrackedHand[]
}

function asPoints(landmarks: NormalizedLandmark[]): Point[] {
  return landmarks.map((point) => ({ x: point.x, y: point.y }))
}

function asWorld(landmarks: NormalizedLandmark[]): Vec3[] {
  return landmarks.map((point) => ({ x: point.x, y: point.y, z: point.z }))
}

function boxOf(points: Point[]): FaceBox {
  let minX = 1
  let minY = 1
  let maxX = 0
  let maxY = 0
  for (const point of points) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  return { minX, minY, maxX, maxY }
}

async function makeHands(fileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>, model: string, delegate: 'GPU' | 'CPU') {
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: model, delegate },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  })
}

/** `face: false` skips loading the face model, which saves memory and start-up time. */
export async function createVision(urls: AssetUrls, options: { face?: boolean } = {}) {
  const fileset = await FilesetResolver.forVisionTasks(urls.wasmUrl)
  const face =
    options.face === false
      ? null
      : await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: urls.faceModelUrl, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: false,
          outputFacialTransformationMatrixes: false,
        })
  let hands: HandLandmarker
  let delegate: 'GPU' | 'CPU' = 'GPU'
  try {
    hands = await makeHands(fileset, urls.handModelUrl, 'GPU')
  } catch {
    delegate = 'CPU'
    hands = await makeHands(fileset, urls.handModelUrl, 'CPU')
  }

  let lastFace = 0
  let lastHand = 0

  return {
    /** Where the hand model runs: the graphics card, or the processor as a fallback. */
    delegate,
    /**
     * Landmarks stay in the video frame's own 0–1 space (not mirrored).
     * Mirror the video + overlay together in CSS so dots stay glued to fingers.
     */
    detect(video: HTMLVideoElement, now: number, wantFace = true): VisionFrame {
      if (video.videoWidth === 0) return { face: null, hands: [] }

      const faceTime = Math.max(Math.round(now), lastFace + 1)
      const handTime = Math.max(Math.round(now), lastHand + 1)
      lastFace = faceTime
      lastHand = handTime

      // Run on the live video element so landmarks match the displayed frame.
      const facePoints = wantFace && face ? face.detectForVideo(video, faceTime).faceLandmarks[0] : undefined
      const handResult = hands.detectForVideo(video, handTime)
      const imageHands = handResult.landmarks ?? []
      const worldHands = handResult.worldLandmarks ?? []

      return {
        face: facePoints?.length ? boxOf(asPoints(facePoints)) : null,
        hands: imageHands.map((landmarks, index) => {
          const name = handResult.handedness?.[index]?.[0]?.categoryName ?? ''
          const score = handResult.handedness?.[index]?.[0]?.score ?? 0
          const image = asPoints(landmarks)
          const world = worldHands[index] ? asWorld(worldHands[index]) : image.map((point) => ({ x: point.x, y: point.y, z: 0 }))
          return {
            landmarks: image,
            image,
            world,
            // With a CSS-mirrored selfie view, swap the label so it matches what you see.
            label: name === 'Left' ? 'Right' : name === 'Right' ? 'Left' : '',
            score,
          }
        }),
      }
    },
    close(): void {
      face?.close()
      hands.close()
    },
  }
}
