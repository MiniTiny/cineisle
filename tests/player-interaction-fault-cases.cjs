module.exports = {
  "recipes": [
    {
      "id": "seek-ms-per-pixel-89",
      "file": "entry/src/main/ets/utils/PlayerPan.ts",
      "old": "seekMillisecondsPerPixel: number = 90",
      "replacement": "seekMillisecondsPerPixel: number = 89",
      "name": "sdk pan forward",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "seek-ms-per-pixel-91",
      "file": "entry/src/main/ets/utils/PlayerPan.ts",
      "old": "seekMillisecondsPerPixel: number = 90",
      "replacement": "seekMillisecondsPerPixel: number = 91",
      "name": "sdk pan forward",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "speedHoldTriggerMs-1",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "speedHoldTriggerMs: number = 500",
      "replacement": "speedHoldTriggerMs: number = 499",
      "name": "sdk repeated hold restores original speed",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "speedHoldTriggerMs1",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "speedHoldTriggerMs: number = 500",
      "replacement": "speedHoldTriggerMs: number = 501",
      "name": "sdk repeated hold restores original speed",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "seekSliderStepMs-1",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "seekSliderStepMs: number = 1000",
      "replacement": "seekSliderStepMs: number = 999",
      "name": "sdk slider actual seek 1000",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "seekSliderStepMs1",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "seekSliderStepMs: number = 1000",
      "replacement": "seekSliderStepMs: number = 1001",
      "name": "sdk slider actual seek 1000",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-consumer",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "playerPanSeekDifference(offset * this.seekPixelScale)",
      "replacement": "playerPanSeekDifference(offset * this.seekPixelScale + 1)",
      "name": "lower pan forward",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "hold-consumer",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "duration: speedHoldTriggerMs",
      "replacement": "duration: speedHoldTriggerMs + 1",
      "name": "sdk repeated hold restores original speed",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "slider-consumer",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "step: seekSliderStepMs",
      "replacement": "step: seekSliderStepMs + 1",
      "name": "sdk slider actual seek 1000",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-lower-clamp-remove",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "Math.max(0, Math.min(this.duration, this.playbackPosition + difference))",
      "replacement": "Math.min(this.duration, this.playbackPosition + difference)",
      "name": "lower pan low-clamp",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-upper-clamp-remove",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "Math.max(0, Math.min(this.duration, this.playbackPosition + difference))",
      "replacement": "Math.max(0, this.playbackPosition + difference)",
      "name": "sdk pan high-clamp",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-frame-width-guard-remove",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "this.panWidth === this.surfaceWidth && this.panHeight === this.surfaceHeight",
      "replacement": "this.panHeight === this.surfaceHeight",
      "name": "sdk active pan cancelled by resized width 0",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-physical-scale-consumer-remove",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "offset * this.seekPixelScale",
      "replacement": "offset",
      "name": "sdk pan physical pixel density maps seek",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-current-clock-consumer",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "this.playbackPosition + difference",
      "replacement": "this.seekAnchor + difference",
      "name": "sdk pan per-sample ownership and current clock",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-end-guard-remove",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "if (allowed && position >= 0)",
      "replacement": "if (position >= 0)",
      "name": "sdk pending pan cancelled by PIN",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "slider-current-permit-remove",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "return this.alive && this.visible && !this.locked && AppLock.permit() && !this.controlsLocked && !this.busy && !this.settingsBusy && !this.pipActive && this.ownerClient === AppService.client &&",
      "replacement": "return this.alive && this.visible && !this.locked && !this.controlsLocked && !this.busy && !this.settingsBusy && !this.pipActive && this.ownerClient === AppService.client &&",
      "name": "lower slider PIN during drag blocks commit",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "hold-repeat-guard-remove",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "this.state !== 'playing' || this.heldSpeed > 0",
      "replacement": "this.state !== 'playing'",
      "name": "sdk repeated hold restores original speed",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "hold-restore-remove",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "if (previous > 0) { this.speed = previous;",
      "replacement": "if (false) { this.speed = previous;",
      "name": "sdk hold end restores original speed",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-axis-ratio-1.99",
      "file": "entry/src/main/ets/utils/PlayerPan.ts",
      "old": "verticalDirectionRatio: number = 2",
      "replacement": "verticalDirectionRatio: number = 1.99",
      "name": "sdk pan diagonal below2",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-axis-ratio-2.01",
      "file": "entry/src/main/ets/utils/PlayerPan.ts",
      "old": "verticalDirectionRatio: number = 2",
      "replacement": "verticalDirectionRatio: number = 2.01",
      "name": "sdk pan vertical boundary2",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-seek-start-49",
      "file": "entry/src/main/ets/utils/PlayerPan.ts",
      "old": "seekStartDistancePx: number = 50",
      "replacement": "seekStartDistancePx: number = 49",
      "name": "sdk pan physical50 strict threshold",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-seek-start-51",
      "file": "entry/src/main/ets/utils/PlayerPan.ts",
      "old": "seekStartDistancePx: number = 50",
      "replacement": "seekStartDistancePx: number = 51",
      "name": "sdk pan physical50 strict threshold",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-center-to-volume",
      "file": "entry/src/main/ets/utils/PlayerPan.ts",
      "old": "Math.trunc(x) > Math.trunc(width / 2)",
      "replacement": "Math.trunc(x) >= Math.trunc(width / 2)",
      "name": "sdk pan physical center is brightness",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-cumulative-axis",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "playerPanAxis(changeX * this.panPixelScale, changeY * this.panPixelScale)",
      "replacement": "playerPanAxis(dx * this.panPixelScale, dy * this.panPixelScale)",
      "name": "sdk pan per-sample ownership and current clock",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-ignore-disabled-vertical",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "axis === 'vertical' && this.ui.vertical !== false",
      "replacement": "axis === 'vertical'",
      "name": "sdk pan disabled vertical allows later seek",
      "suite": "player-interaction-contract.test.cjs"
    },
    {
      "id": "pan-premature-owner",
      "file": "entry/src/main/ets/pages/Player.ets",
      "old": "this.panMode = 'seek'; this.panX = x; this.panY = y; this.panPreviousX = dx; this.panPreviousY = dy;\n      }\n    }",
      "replacement": "this.panMode = 'seek'; this.panX = x; this.panY = y; this.panPreviousX = dx; this.panPreviousY = dy;\n      } else { this.panMode = 'ignored'; }\n    }",
      "name": "sdk pan disabled seek allows later vertical",
      "suite": "player-interaction-contract.test.cjs"
    }
  ],
  "controls": [
    {
      "phase": "av-create",
      "name": "sdk pan forward",
      "suite": "player-interaction-contract.test.cjs",
      "scope": "player-interaction",
      "nativeInit": true
    },
    {
      "phase": "native-seek",
      "name": "sdk pan forward",
      "suite": "player-interaction-contract.test.cjs",
      "scope": "player-interaction",
      "nativeInit": "seek",
      "requiredCalls": {
        "ui-action": 1,
        "controller-seek": 1
      }
    },
    {
      "phase": "native-speed",
      "name": "sdk repeated hold restores original speed",
      "suite": "player-interaction-contract.test.cjs",
      "scope": "player-interaction",
      "nativeInit": "speed",
      "requiredCalls": {
        "ui-action": 1
      }
    },
    {
      "phase": "slider-enum",
      "name": "lower slider actual seek 1000",
      "suite": "player-interaction-contract.test.cjs",
      "scope": "player-interaction",
      "nativeInit": "enum",
      "requiredCalls": {
        "ui-action": 1
      }
    },
    {
      "phase": "ui-compile",
      "name": "sdk pan forward",
      "suite": "player-interaction-contract.test.cjs",
      "scope": "player-interaction",
      "requiredCalls": {
        "av-create": 1,
        "controller-ready": 1
      }
    },
    {
      "phase": "setup",
      "name": "lower pan forward",
      "suite": "player-interaction-contract.test.cjs",
      "scope": "player-interaction"
    }
  ],
  "scope": "player-interaction",
  "fixture": "tests/player-interaction-fixture.cjs",
  "earlyPhase": "native-seek",
  "earlyOld": "const route = h.route();",
  "earlyReplacement": "trace.call('native-seek', () => {}); const route = h.route();",
  "selfFaults": [
    {
      "id": "native-av-observer-remove",
      "phase": "av-create",
      "file": "tests/player-interaction-fixture.cjs",
      "old": "trace.call('av-create', async () => {",
      "replacement": "((phase, operation) => operation())('av-create', async () => {",
      "status": "invalid"
    },
    {
      "id": "native-seek-observer-remove",
      "phase": "native-seek",
      "file": "tests/player-interaction-fixture.cjs",
      "old": "trace.call('native-seek', () => {",
      "replacement": "((phase, operation) => operation())('native-seek', () => {",
      "status": "detected"
    }
  ],
  "extraScopes": [
    "entry/src/main/resources"
  ]
};
