// Offline snapshot of manifest.raidArt and the three frame tables used by Schedule.
window.scheduleRaids = {
  "cards": {
    "cinder-aerie": {
      "sky": "cinder-aerie/sky",
      "layers": [
        ["cinder-aerie/15/0", 0, 62, 64, 32],
        ["cinder-aerie/15/1", 64, 62, 64, 32],
        ["cinder-aerie/15/2", 128, 62, 64, 32],
        ["cinder-aerie/15/3", 192, 62, 64, 32],
        ["cinder-aerie/15/3", -32, 78, 64, 32],
        ["cinder-aerie/15/0", 32, 78, 64, 32],
        ["cinder-aerie/15/1", 96, 78, 64, 32],
        ["cinder-aerie/15/2", 160, 78, 64, 32],
        ["cinder-aerie/15/2", 0, 94, 64, 32],
        ["cinder-aerie/15/3", 64, 94, 64, 32],
        ["cinder-aerie/15/0", 128, 94, 64, 32],
        ["cinder-aerie/15/1", 192, 94, 64, 32],
        ["ash-bridge", 22, 44, 57, 36],
        ["signal-door", -22, 0, 74, 72],
        ["obsidian-buttress", 181, 3, 61, 86],
        ["signal-lamp", -10, 37, 32, 53],
        ["basalt-fracture", 147, 84, 44, 20]
      ],
      "boss": ["veyr/breath", 47, 0, 170, 94],
      "foes": ["cinder-runner", "hatch-guard", "ashcaller", "veyr"]
    },
    "ironwake-redoubt": {
      "sky": "ironwake-redoubt/sky",
      "layers": [
        ["ironwake-redoubt/15/0", 0, 65, 64, 32],
        ["ironwake-redoubt/15/1", 64, 65, 64, 32],
        ["ironwake-redoubt/15/2", 128, 65, 64, 32],
        ["ironwake-redoubt/15/3", 192, 65, 64, 32],
        ["ironwake-redoubt/15/3", -32, 81, 64, 32],
        ["ironwake-redoubt/15/0", 32, 81, 64, 32],
        ["ironwake-redoubt/15/1", 96, 81, 64, 32],
        ["ironwake-redoubt/15/2", 160, 81, 64, 32],
        ["ironwake-redoubt/15/2", 0, 97, 64, 32],
        ["ironwake-redoubt/15/3", 64, 97, 64, 32],
        ["ironwake-redoubt/15/0", 128, 97, 64, 32],
        ["ironwake-redoubt/15/1", 192, 97, 64, 32],
        ["floodwall-tower", -18, 5, 81, 81],
        ["sluice-gate", 163, 19, 69, 68],
        ["tide-breaker", -21, 73, 67, 45],
        ["blue-beacon", 180, 50, 39, 46]
      ],
      "boss": ["keeper/idle", -6, -35, 253, 139],
      "foes": ["gate-sentry", "winch-runner", "floodwall-sentry", "yard-runner", "ironwake-keeper"],
      "partyOnly": ["winch-guard", "wall-archer", "ironwake-captain", "yard-archer"]
    }
  },
  "foes": {
    "veyr": {
      "name": "Veyr, the Ashwing",
      "portrait": "veyr/portrait"
    },
    "cinder-runner": {
      "name": "Cinder runner",
      "portrait": "cinder-runner/portrait"
    },
    "hatch-guard": {
      "name": "Hatch guard",
      "portrait": "hatch-guard/portrait"
    },
    "ashcaller": {
      "name": "Ashcaller",
      "portrait": "ashcaller/portrait"
    },
    "gate-sentry": {
      "name": "Gate sentry",
      "portrait": "gate-sentry/portrait"
    },
    "winch-runner": {
      "name": "Winch runner",
      "portrait": "winch-runner/portrait"
    },
    "floodwall-sentry": {
      "name": "Floodwall sentry",
      "portrait": "floodwall-sentry/portrait"
    },
    "yard-runner": {
      "name": "Yard runner",
      "portrait": "yard-runner/portrait"
    },
    "winch-guard": {
      "name": "Winch guard",
      "portrait": "winch-guard/portrait"
    },
    "wall-archer": {
      "name": "Wall archer",
      "portrait": "wall-archer/portrait"
    },
    "ironwake-captain": {
      "name": "Ironwake Captain",
      "portrait": "ironwake-captain/portrait"
    },
    "yard-archer": {
      "name": "Yard archer",
      "portrait": "yard-archer/portrait"
    },
    "ironwake-keeper": {
      "name": "Ironwake Keeper",
      "portrait": "ironwake-keeper/portrait"
    }
  },
  "sheets": {
    "cinder-aerie": [
      "raids/cinder-aerie.a9ca851510.png",
      {
        "cinder-aerie/15/0": [132, 68, 64, 32],
        "cinder-aerie/15/1": [198, 68, 64, 32],
        "cinder-aerie/15/2": [264, 68, 64, 32],
        "cinder-aerie/15/3": [330, 68, 64, 32],
        "ash-bridge": [509, 68, 118, 74],
        "signal-door": [629, 68, 118, 114],
        "obsidian-buttress": [877, 68, 42, 59],
        "signal-lamp": [921, 68, 35, 58],
        "basalt-fracture": [984, 68, 23, 30]
      }
    ],
    "ironwake-redoubt": [
      "raids/ironwake-redoubt.8754375ebf.png",
      {
        "ironwake-redoubt/15/0": [132, 68, 64, 32],
        "ironwake-redoubt/15/1": [198, 68, 64, 32],
        "ironwake-redoubt/15/2": [264, 68, 64, 32],
        "ironwake-redoubt/15/3": [330, 68, 64, 32],
        "floodwall-tower": [601, 68, 119, 119],
        "sluice-gate": [396, 68, 111, 109],
        "tide-breaker": [0, 189, 93, 65],
        "blue-beacon": [146, 189, 38, 45]
      }
    ],
    "raid-art": [
      "raids/actors.8faad10d29.png",
      {
        "cinder-aerie/sky": [228, 90, 216, 82],
        "veyr/breath": [324, 0, 160, 88],
        "ironwake-redoubt/sky": [446, 90, 216, 82],
        "keeper/idle": [664, 90, 160, 88],
        "veyr/portrait": [324, 180, 64, 64],
        "cinder-runner/portrait": [330, 336, 64, 64],
        "hatch-guard/portrait": [330, 468, 64, 64],
        "ashcaller/portrait": [330, 600, 64, 64],
        "gate-sentry/portrait": [330, 732, 64, 64],
        "winch-runner/portrait": [330, 864, 64, 64],
        "floodwall-sentry/portrait": [330, 996, 64, 64],
        "yard-runner/portrait": [330, 1128, 64, 64],
        "winch-guard/portrait": [330, 1260, 64, 64],
        "wall-archer/portrait": [330, 1392, 64, 64],
        "ironwake-captain/portrait": [330, 1524, 64, 64],
        "yard-archer/portrait": [330, 1656, 64, 64],
        "ironwake-keeper/portrait": [330, 1788, 64, 64]
      }
    ]
  }
}
