export type AspectRatio = '9:16' | '1:1' | '4:5' | '16:9';

export type BrowserResolution = '720p' | '1080p' | '2k';

export type BrowserReframeMode = 'crop' | 'fit-blur' | 'fit-image';

/** How the custom background image is placed in 'fit-image' mode. */
export type BrowserBackgroundLayout = 'cover' | 'bars';

export interface CaptionCue {
  /** Absolute start time in the source video, in seconds. */
  start: number;
  /** Absolute end time in the source video, in seconds. */
  end: number;
  text: string;
}

export interface CaptionStyleInput {
  fontFamily?: string;
  fontSize?: number;
  textColor?: string;
  highlightColor?: string;
  backgroundColor?: string;
  backgroundOpacity?: number;
  textAlign?: 'left' | 'center' | 'right';
  xPercent?: number;
  yPercent?: number;
  uppercase?: boolean;
}

export interface WorkerFileInput {
  name: string;
  /** Blob/File handle. Sent to the worker by reference and mounted with WORKERFS, so it is never copied into memory. */
  blob: Blob;
}

export interface WorkerRenderRequest {
  type: 'render';
  jobId: string;
  input: WorkerFileInput;
  audioInput?: WorkerFileInput;
  backgroundImage?: WorkerFileInput;
  start: number;
  end: number;
  aspectRatio: AspectRatio;
  resolution?: BrowserResolution;
  reframe?: BrowserReframeMode;
  backgroundLayout?: BrowserBackgroundLayout;
  /** Source video size, used to place the logo inside the top and bottom bars. */
  sourceWidth?: number;
  sourceHeight?: number;
  cropCenterX?: number;
  fps?: number;
  captions?: CaptionCue[];
  captionStyle?: CaptionStyleInput;
}

export interface WorkerPreloadRequest {
  type: 'preload';
  jobId: string;
}

export type WorkerRequest = WorkerRenderRequest | WorkerPreloadRequest;

export type WorkerResponse =
  | {
      type: 'progress';
      jobId: string;
      progress: number;
      stage?: string;
    }
  | {
      type: 'result';
      jobId: string;
      data: ArrayBuffer;
    }
  | {
      type: 'error';
      jobId: string;
      message: string;
    }
  | {
      type: 'loaded';
      jobId: string;
    };
