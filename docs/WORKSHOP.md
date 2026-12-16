# Vehicle workshop

Open **Vehicle workshop** on the title screen or go to `/workshop.html`. The shop has its own drawing file and test range. Nothing you do there changes your career, the Cub or its flight model.

## Take a machine apart

The first drawing is an electric buggy. Pick the battery, press **Test** and hold W. Watch its voltage and current. Stop, remove the battery, and run the same test. Undo restores the part and its wiring. Use **Open drawing** for a clean copy of a starter or an empty bench. Save any build you want to keep by name before switching drawings.

- Drag to orbit, right-drag to pan, scroll to zoom. F frames the selected component. Fit frames the whole machine.
- Use **+ Parts** to add stock, equipment and saved kits. Edit stock dimensions and material in the inspector. Use Move or Rotate and drag the axes. Numeric positions are in metres. Forward is +X, up is +Y and right is +Z.
- Choose **Join ports** on the moving part. Pick both ports and the joint. Alignment fits bores, faces, bolt holes or gears when supported. Clear Align if you've already placed the parts. Select a connection marked × to disconnect it. Moving a part independently can break alignment.
- Shift-click to select multiple parts. Pack them, then save the module. Add it from **+ Parts** to reuse it, or unpack to edit the pieces. Connections across the group boundary become exposed ports.
- Use Ctrl/Cmd Z and Shift Ctrl/Cmd Z for drawing history. The current drawing and named copies save locally in this browser. Export and import use engineering assembly JSON. Running test state resets on Stop.

## Experiments

**Bolted plates.** Inspect the clamp force, change the torque and try the static pull test on the bench. Pick a part to hold in the vise and apply a force to another. Try disconnecting the fastener. The load path should disappear.

**Bench.** Try the cargo winch, wind tower, cabin power or shelter. Use the switches under Conditions. Change the wind, light, temperature or snow load. Click parts to read their probes. Use the battery, switch, motor and shaft connections in the buggy as a wiring example.

**Range.** The buggy and four-rotor Lifter start on the runway. The skimmer starts on the lake. The glider launches at 21 m/s above the runway. Hold W for the master switch, A/D to steer, arrows up/down to pitch and Space for wheel brakes. Xbox uses RT, left stick and A in range tests. Editing uses keyboard and mouse. Escape stops the test.

## Simulation limits

The bench uses the engineering graph for static strength, power, shafts, heat and signals. The proving ground holds the layout together as one rigid fixture, including parts without structural connections. Links do not articulate or break the chassis apart during driving. Drawing errors such as a binding axle block range launch.

Rapier integrates the body and non-wheel contacts. Tires use spring contact with slip-limited traction. Front wheels steer. A motor attached to a tire hub or fan drives the shared shaft. Range switches close together. A powered wind rotor approximates a reversible fan. Tilt and steering act on vertical fans and lake propulsion. A flat plate model samples both halves of each sheet for lift and drag. Aft sheets act as tail controls and wide forward panels bank. Box parts on the lake displace water at four sample points. These are experimental game models. They have no aircraft performance or structural certification. Hardware is a combined bolt, washer and nut. The component meshes simplify some internal shapes.

The shop is a prototype for developing vehicles independently of the live world. Freeform machining, individual hand tools, hydraulic circuits, moving structural joints and using the resulting vehicles in the valley remain future work.
