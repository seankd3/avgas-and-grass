# Vehicle workshop

Open **Vehicle workshop** on the title screen or go to `/workshop.html`. The shop has its own drawing file and test range. Nothing you do there changes your career, the Cub or its flight model.

## Take a machine apart

The first drawing is an electric buggy. Pick the battery, press **Test** and hold W. Watch its voltage and current. Stop, remove the battery, and run the same test. Undo restores the part and its wiring. Use **Open drawing** for a clean copy of a starter or an empty bench. Save any build you want to keep by name before switching drawings.

- Drag to orbit, right-drag to pan, scroll to zoom. F frames the selected component. Fit frames the whole machine.
- Use **+ Parts** to add stock, equipment and saved kits. Edit stock dimensions and material in the inspector. Use Move or Rotate and drag the axes. Numeric positions are in metres. Forward is +X, up is +Y and right is +Z.
- Choose **Join ports** on the moving part. Pick both ports and the joint. Alignment fits bores, faces, bolt holes or gears when supported. Clear Align if you've already placed the parts. Select a connection marked × to disconnect it. Moving a part independently can break alignment.
- Shift-click to select multiple parts. Pack them, then save the module. Add it from **+ Parts** to reuse it, or unpack to edit the pieces. Connections across the group boundary become exposed ports.
- Use Ctrl/Cmd Z and Shift Ctrl/Cmd Z for drawing history. The current drawing and named copies save locally in this browser. Export and import use engineering assembly JSON. Running test state resets on Stop.

## Build it in the field

Every named drawing that compiles without a drawing error is in the field's build list, after the starter blueprints, as **Workshop · name**. On foot, press **V** (Xbox: tap **D-pad →**) and step through with **[ / ]** (**LT / Y**). The drawing stands on its lowest part and runs live in the weather where you put it. Switches, stoves, lamps, batteries, rotors and the multimeter work as they do on the starter builds, and you can snap parts onto it. A drawing saved in the Workshop in another tab shows up at once. To keep a build you changed in the field, point at it in build mode and press **K**. It saves as a new named drawing and never replaces one. The field builds it standing still. Wheels, joints and range driving stay in the Workshop.

## Experiments

**Bolted plates.** Inspect the clamp force, change the torque and try the static pull test on the bench. Pick a part to hold in the vise and apply a force to another. Try disconnecting the fastener. The load path should disappear.

**Bench.** Try the cargo winch, wind tower, cabin power or shelter. Use the switches under Conditions. Change the wind, light, temperature or snow load. Click parts to read their probes. Use the battery, switch, motor and shaft connections in the buggy as a wiring example.

**Range.** The buggy and four-rotor Lifter start on the runway. The skimmer starts on the lake. The glider launches at 21 m/s above the runway. Hold W for the master switch, A/D to steer, arrows up/down to pitch and Space for wheel brakes. Xbox uses RT, left stick and A in range tests. Editing uses keyboard and mouse. Escape stops the test.

## Hand tools

- Select a plate and choose **Drill**. Click the drawing to mark a centre or enter exact coordinates. The bit removes material, shifts the centre of mass and creates a numbered port for hardware. Dimensions are in millimetres. The four original mounting holes remain part of the stock definition. The 64 additional holes must fit without touching.
- **Measure** reads the separation between two ports anywhere on the machine, including inside kits. **Saw** shortens tubes, shafts and lumber from the positive X end. The other end stays put. The offcut is discarded and stock mounting patterns recalculate.
- Use the **Torque wrench** on a fastened connection and watch the clamp load. A turn too far can exceed the bolt's yield limit. Undo reverses tool operations.

## Moving machinery

**Bush trailer.** Hold W and steer through a turn. The trailer follows on its own tires. Inspect the tongue and hitch to see how two drilled plates form a hinge.

**Lift truck.** Hold E to pump the rear platform up, release to hold, and hold Q to open the return valve. Watch stroke and pressure. Disconnect the hose or try a heavier platform and lower the relief pressure. A single acting jack needs gravity or another load to bring it back down.

For a custom build, select the moving part first. Join its port to the support using **hinge** or **slider**. Fixed and fastened parts travel with it. For a guided lift, join a linear carriage's track to a hydraulic slide's track and hose the hand pump outlet to the slide inlet. The slide travels along the rail's local X axis. The carriage must start within the rail ends. Each powered slide needs its own pump. E and Q operate all pumps together.

## Into the valley

Choose **Runway** or **Air launch** for Spruce Creek, or **Lake** for Loon Lake. **Test** runs the drawing on the simple range. **Field run** takes the current drawing into the valley. Drag to look around and zoom with the wheel. H toggles the full view. Escape returns to the bench. Field runs use a separate clear afternoon in the game's landscape. Terrain, water, trees and buildings affect the vehicle. Career progress, placed camps and inventory stay separate.

## Simulation limits

The bench uses the engineering graph for static strength, power, shafts, heat and signals. Driving keeps loose parts on the main jig. Each moving branch has one parent joint. Closed linkages are rejected. Directly linked bodies ignore mutual collisions. Joints do not fracture. Hydraulic flow, fluid compliance and pressure relief are approximations for a pump and one cylinder. The tools work through measurements and drawings. Machining is limited to stock cuts and round bores.

Rapier integrates each body and its non-wheel contacts. Collision shapes and aerodynamic surfaces approximate the stock envelope. Tires use spring contact with slip-limited traction. Front wheels steer. A motor attached to a tire hub or fan drives the shared shaft. Range switches close together. A powered wind rotor approximates a reversible fan. Tilt and steering act on vertical fans and lake propulsion. A flat plate model samples both halves of each sheet for lift and drag. Aft sheets act as tail controls and wide forward panels bank. Box parts in water displace water at four sample points. These are experimental game models. They have no aircraft performance or structural certification. Hardware is a combined bolt, washer and nut. The component meshes simplify some internal shapes.
