# Vehicle workshop

Open **Vehicle workshop** on the title screen or go to `/workshop.html`. The shop has its own drawing file and test range. Design and testing are free. Save a drawing by name to see what it takes to build in your career.

## Take a machine apart

The first drawing is an electric buggy. Pick the battery, press **Test** and hold W. Watch its voltage and current. Stop, remove the battery, and run the same test. Undo restores the part and its wiring. Use **Open drawing** for a clean copy of a starter or an empty bench. Save any build you want to keep by name before switching drawings.

- Drag empty space to orbit, right-drag to pan, scroll to zoom. F frames the selected component. Fit frames the whole machine. **Parts** in the top bar shows or hides the parts tray. Save, export and import are under **•••** (Ctrl S to save).
- Drag a part from **+ Parts** onto the bench, or click it to add it above the machine. Edit dimensions and material in the inspector. Move and Rotate give precise gizmo moves, and the numeric position is under **Position**. Positions are in metres. Forward is +X, up is +Y and right is +Z.
- To join parts, pick one up and carry it toward a free port on another part. A brass ring shows where it will seat. Let go and it aligns and joins: a shaft drops into its bore, bolt holes line up and take a bolt, faces meet flush and gears mesh. R turns what you carry a quarter turn. Alt-drag carries everything rigidly joined to the part. Carry a part away from its joints and it comes off them. Each joint in the inspector shows its kind: click it to switch, say from fixed to hinge, or × to disconnect.
- Wires, hoses, belts and signals run port to port. Select a part to show its free ports as brass dots, then drag from a dot to another port. A port it can't join gives you the span between them instead.
- Shift-click or Ctrl A to select several parts. Pack them, then save the module. Add it from **+ Parts** to reuse it, or unpack to edit the pieces. Connections across the group boundary become exposed ports.
- **Repeat** places a row along X, Y or Z. Negative pitch reverses the direction. **Mirror** copies across a plane at the chosen coordinate. Both use millimetres and copy internal joints and wiring. Real parts keep their handedness. Leave parts on the plane out of the selection.
- **Saw** trims tube and timber to length, square or with the blade leaning. Measure from the −X end, which stays put. Holes stay where they were drilled. **Notch** cuts a housing across a timber. Both show in the piece's weight and balance, and a cut that can't be made changes nothing.
- Every cut costs strength where it is. A hole near an edge or close to another can crack under a load the solid part carries, a bolt near the end of a timber can split it out, and a notch splits soonest in the face that stretches.
- Choose an existing bolted connection and **Fill matching holes** to reuse its hardware and torque on other empty, aligned holes between the same two parts. Undo takes the whole operation back in one step.
- Use Ctrl/Cmd Z and Shift Ctrl/Cmd Z for drawing history. The current drawing and named copies save locally in this browser. Export and import use engineering assembly JSON. Running test state resets on Stop.

## Set up a second workshop

Try **Bolted plates**. Save a named copy, return to Spruce Creek and walk into the hangar. Press **O** on foot or choose **Field workshop** in the pause menu.

1. Open **Build from drawings**. A packed kit costs $15 plus $6 per kg. It travels as a fixed copy of this drawing and takes no tools to place. For a one-off job, fly that.
2. To make a supply of brackets instead, **Order equipment & stock**. Order a folding workbench and a 25 kg crate of stock ($100). Each crate is set down on the hangar floor ahead of you. Carry them to the Cub and load them by hand. Both take space and count toward weight and balance.
3. At another strip, get out and open **Set up equipment & kits** within 8 m of the Cub or 4 m of a crate you set down. Turn with Q/E or LB/RB. Place with Enter or A on clear ground off the runway.
4. Stand within 12 m of the bench and stock, or leave the stock aboard and work beside the Cub. Choose **Build from drawings → Fabricate here**. This bracket uses 1 kg. Blocked previews cost nothing. Dismantling a finished build returns no stock.
5. Drill an extra hole in the drawing and check its new requirements. Fly in a drill press and generator, or order the new version as a kit. Leave equipment at any number of sites. **Freight** lists the workshop freight aboard the Cub and the crates and machines within 15 m of you. **Pack up a machine** returns it to a crate and removes its capability there.

The Spruce Creek hangar supplies every tool and mains power to anyone inside it or at its open door. The runway and apron are not the hangar. Elsewhere, each job needs a bench. Custom plate bores need a drill press, shafts and bushings a lathe, gears and guides a mill, and bearings and pulleys a press. Fixed joints between metal tubes and plates need a welder. A single part over 25 kg needs a hoist.

Stock is pooled by weight, rounded up once per drawing to whole kg. Bench-only drawings still go straight into placement. Starter blueprints and loose snap-on parts remain free.

## Build your own machinery

Open **Vehicle workshop → Open drawing → Skid generator**. Change the engine displacement, press **Test** on the bench and turn up **Load bank · W**. Watch the rpm, output, fuel and temperature. If the engine bogs below cut-in, try a bigger engine or a different ratio. If the breaker opens, reduce the load and reset it.

Start from an empty bench with **+ Parts**, or modify a starter. Carry a hub onto a matching shaft end to seat it. For a belt drive, fix each pulley to its shaft, line up the grooves and join them with a belt. The build sheet checks the drive path, including parts inside kits.

- **Generator.** Drive an inverter alternator with a petrol engine, a wind rotor or a wired DC motor. Wind and battery sets can keep turning when the panel output is off. Fit a switch in a motor circuit to save charge.
- **Belt drill, Bench turning lathe and Vertical mill.** Drive a tool spindle with an induction motor. Try a larger driven pulley, then compare speed with the cutter engaged. Choose the operation on the spindle.
- **Motor welder.** Couple the motor to a welding dynamo. Higher arc current takes more torque. The arc strikes once the dynamo comes up to speed.
- **Shop press.** Hose the hand pump to a shop ram. Change the ram operation to make a hoist. A larger bore gives more force and less travel per stroke.

Save a named copy. On foot, use **O → Build from drawings** to assemble it from stock, machine it at an equipped bench or order a packed kit. Set it up beside a folding workbench and use **Power & machinery** to connect it. A new petrol build starts dry. Fuel it before starting. Packing preserves the drawing, remaining fuel, battery charge and broken gears. Point at a stripped gear and use **O → Inspect** to replace it.

Each drawing supports one working head and one driver. Any engine, wind rotor or DC motor can turn any head, and an induction motor can turn any head but an alternator, since it runs from the panel the alternator would feed. Connect more machines at the panel. Motors and heads are configurable components modeled at the shaft and terminals. The game does not check alignment of frame supports or clearance between all moving parts.

## Build an engine from parts

Open **Single-cylinder engine** or **Inline twin engine**, or select the engine in **Skid generator** and choose **Open into parts**. The drawing keeps the shaft and foot joined. Press **Test**, then hold **S** or the **Crank** button to turn it over on the starter. Press X to see through the crankcase, barrel and head while it runs.

Take it apart and put it back by hand. Each seat takes one part: the crankshaft goes in the main bearing, the flywheel on the rear journal, a rod on each crank pin and a piston on each rod. A barrel goes on each deck, a head on each barrel, then a plug and a carburettor on each head. The camshaft and magneto go on the side of the crankcase. Drop a part from the tray onto its seat and its journal is sized to match. Its fit is yours to set.

Nothing stops you from testing a bad engine. It behaves the way its parts make it:

- A piston too tall for its deck strikes the head and stops the crank short of top dead centre.
- Under 0.02 mm of piston clearance, the piston drags and heats the barrel. As the barrel grows hot the clearance closes and it seizes. Over about 0.18 mm, it blows by and runs weak.
- A plug gap outside about 0.35 to 1.1 mm, or a mixture richer than about 10:1 or leaner than about 18:1, cranks without catching. Near those edges it misfires.
- A light flywheel runs lumpy. Without one the crank stalls between compressions.
- A cylinder with no rod or piston turns over free. A drawing with no crankshaft gives the starter nothing to turn.
- The magneto sets the governed speed and the spark timing. A longer cam duration breathes better at speed. A smaller venturi chokes it.

Changing a part's size keeps what is fitted to it on its seats. A longer rod lifts its piston, and a taller deck raises the barrel and everything on it. A parts-built engine in a generator starts on its own electric starter and burns fuel from the set's tank, like the catalogue engine.

## Power and machinery

Try the bracket again with a custom bore. Open **O → Power & machinery** on foot. Each portable bench has its own isolated 120 V panel with two generator inlets and four tool outlets. Spruce Creek's permanent machines are already wired to mains. Portable equipment there still needs its own connections.

1. Select the drill press and connect its lead to the bench. Connect a generator to that same bench, then walk to it and start it with **E** or **A**. The heavy cord is shorter. The light cord reaches farther but drops more voltage and trips at lower current. Allow 1.5 m for the drops. Each machine includes both leads.
2. Choose **Build from drawings**, the drilled bracket and **Start at** your bench. This reserves the stock once and starts a workpiece. Leave the menu to run time. Look at a machine with **M** for readings. Use **E** or controller **A** on a generator to stop or start it, or on the working machine or bench to pause and resume feed.
3. Collect the finished crate beside the bench with **Set up equipment & kits**. A replacement made through **Inspect → Machine spare** also arrives as a crate. Carry it to the damaged part and use **Fit from crate**. Changing a saved drawing leaves work already in progress alone.

**Try an overload.** Put a 2,100 W welder on one 1,500 W generator. The bench's status in **Power & machinery** shows the tripped breaker. Add a second generator to the same panel, use a heavy lead for the welder, then reset the breaker and restart the set with **E** at each. A motor can draw extra current during run-up. An idle machine can be test-run with **E** while other work is under way. Read the panel with the multimeter (**M**) to decide what to turn off.

**Refuelling.** A catalog generator ships with 2 L in a 4 L tank. It burns fuel even while idling. Stop it, aim a filled jerry can at it and hold **E** to pour. In the Spruce Creek hangar you can also buy hangar fuel from the generator's page, standing at its tank. A glance gives a rough tank level; the meter gives the litres. Packed weight follows fuel remaining. Disconnecting a tool, moving it or running out of fuel leaves progress on the bench. Finish its workpiece before packing the bench.

**Manual operations.** Assign the press or hoist to the bench. When the work reaches that stage, pump at the machine with **E** or **A**. Each stroke delivers a fixed volume of oil. A heavier lift takes more strokes.

**Simulation limits.** This is a game model. A single-phase RMS circuit solves source sharing, lead resistance, losses and current each step. It assumes compatible inverter generators. DC circuits transfer power to the shop through a motor shaft and inverter alternator. Motors use a lumped torque and heat model. Stroke work, machining rates and trip curves are tuned for play. Stock combines materials by mass. Cords follow the ground visually and have no collision. The controls menu pauses time.

## Repair a machine

Use M to probe a field build. Stand within reach, point at a part and press **O → Inspect**. Replace an electrically failed part or depleted battery using stock and a bench or a toolbox in hand. Fix the cause or it may fail again. Electrical faults and charge stay with the placed machine through snap edits and career saves. Drawings store the design only. Heat and transient motion reset on reload.

## Build it in the field

Every named drawing that compiles without a drawing error is in the field's build list, after the starter blueprints, as **Workshop · name**. On foot, press **V** (Xbox: tap **D-pad →**) and step through with **[ / ]** (**LT / Y**). The drawing stands on its lowest part and runs live in the weather where you put it. Switches, stoves, lamps, batteries, rotors and the multimeter work as they do on the starter builds, and you can snap parts onto it. A drawing saved in the Workshop in another tab shows up at once. To keep a build you changed in the field, point at it in build mode and press **K**. It saves as a new named drawing and never replaces one. The field builds it standing still. Wheels, joints and range driving stay in the Workshop.

## Experiments

**Bolted plates.** Inspect the clamp force, change the torque and try the static pull test on the bench. Pick a part to hold in the vise and apply a force to another. Try disconnecting the fastener. The load path should disappear.

**Bench.** Try the cargo winch, wind tower, cabin power or shelter. Use the switches under Conditions. Change the wind, light, temperature or snow load. Click parts to read their probes. Use the battery, switch, motor and shaft connections in the buggy as a wiring example.

**Range.** The buggy and four-rotor Lifter start on the runway. The skimmer starts on the lake. The glider launches at 21 m/s above the runway. Hold W for the master switch, A/D to steer, arrows up/down to pitch and Space for wheel brakes. Xbox uses RT, left stick and A in range tests. Editing uses keyboard and mouse. Escape stops the test.

## Hand tools

- Select a plate and choose **Drill**. Click the drawing to mark a centre or enter exact coordinates. The bit removes material, shifts the centre of mass and creates a numbered port for hardware. Dimensions are in millimetres. The four original mounting holes remain part of the stock definition. The 64 additional holes must fit without touching.
- Drag from one port to another to read the span between them, anywhere on the machine. **Saw** shortens tubes, shafts and lumber from the positive X end. The other end stays put. The offcut is discarded and stock mounting patterns recalculate.
- Set the torque on a fastened connection in the inspector. Hover it to read the clamp load. Too much torque can yield the bolt. Undo reverses tool operations.

## Moving machinery

**Bush trailer.** Hold W and steer through a turn. The trailer follows on its own tires. Inspect the tongue and hitch to see how two drilled plates form a hinge.

**Lift truck.** Hold E to pump the rear platform up, release to hold, and hold Q to open the return valve. Watch stroke and pressure. Disconnect the hose or try a heavier platform and lower the relief pressure. A single acting jack needs gravity or another load to bring it back down.

For a custom build, select the moving part first. Join its port to the support using **hinge** or **slider**. Fixed and fastened parts travel with it. For a guided lift, join a linear carriage's track to a hydraulic slide's track and hose the hand pump outlet to the slide inlet. The slide travels along the rail's local X axis. The carriage must start within the rail ends. Each powered slide needs its own pump. E and Q operate all pumps together.

## Into the valley

Choose **Runway** or **Air launch** for Spruce Creek, or **Lake** for Loon Lake. **Test** runs the drawing on the simple range. **Field run** takes the current drawing into the valley. Drag to look around and zoom with the wheel. H toggles the full view. Escape returns to the bench. Field runs use a separate clear afternoon in the game's landscape. Terrain, water, trees and buildings affect the vehicle. Career progress, placed camps and inventory stay separate.

## Simulation limits

The bench uses the engineering graph for static strength, power, shafts, heat and signals. Driving keeps loose parts on the main jig. Each moving branch has one parent joint. Closed linkages are rejected. Directly linked bodies ignore mutual collisions. Joints do not fracture. Hydraulic flow, fluid compliance and pressure relief are approximations for a pump and one cylinder. The tools work through measurements and drawings. Machining is limited to stock cuts and round bores.

Rapier integrates each body and its non-wheel contacts. Collision shapes and aerodynamic surfaces approximate the stock envelope. Tires use spring contact with slip-limited traction. Front wheels steer. A motor attached to a tire hub or fan drives the shared shaft. Range switches close together. A powered wind rotor approximates a reversible fan. Tilt and steering act on vertical fans and lake propulsion. A flat plate model samples both halves of each sheet for lift and drag. Aft sheets act as tail controls and wide forward panels bank. Box parts in water displace water at four sample points. These are experimental game models. They have no aircraft performance or structural certification. Hardware is a combined bolt, washer and nut. The component meshes simplify some internal shapes.
