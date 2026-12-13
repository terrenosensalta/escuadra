import UIKit
import ARKit
import SceneKit
import ExpoModulesCore

/// Vista nativa iOS que replica el motor de la app oficial "Medidas" de Apple
/// (ARWorldTrackingConfiguration 6-DOF + LiDAR + Raycast sobre planos reales + Anclas 3D fijas)
/// potenciada para construcción con guía láser verde 3D a 90° exactos e imán ortogonal.
public class ARKitMeasureView: ExpoView, ARSCNViewDelegate, ARSessionDelegate {
  private let sceneView = ARSCNView(frame: .zero)

  // Eventos enviados a React Native
  let onMeasureUpdate = EventDispatcher()
  let onPointsChanged = EventDispatcher()

  // Propiedades configurables desde JS
  var snapOrtho: Bool = true
  var showLaserSquare: Bool = true {
    didSet { updateSquareLaserGuides() }
  }
  var unit: String = "m"

  // Estado 3D en el mundo real (coordenadas ARKit en metros)
  private var anchorPositions: [SIMD3<Float>] = []
  private var anchorNodes: [SCNNode] = []
  private var segmentNodes: [SCNNode] = []
  private var liveLineNode: SCNNode?
  private var laserGuideNode: SCNNode?
  private var reticleNode: SCNNode?

  private var currentHitPosition: SIMD3<Float>?
  private var lastUpdateTimestamp: TimeInterval = 0
  private var wasAtSquare90: Bool = false
  private var hasLiDAR: Bool = false

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    setupSceneView()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    sceneView.frame = bounds
  }

  public override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    if newWindow != nil {
      startARSession()
    } else {
      sceneView.session.pause()
    }
  }

  private func setupSceneView() {
    sceneView.delegate = self
    sceneView.session.delegate = self
    sceneView.automaticallyUpdatesLighting = true
    sceneView.autoenablesDefaultLighting = true
    sceneView.preferredFramesPerSecond = 60
    addSubview(sceneView)

    // Retícula 3D sobre la superficie real (como el anillo blanco/amarillo de Apple Medidas)
    let ring = SCNTorus(ringRadius: 0.028, pipeRadius: 0.0025)
    ring.firstMaterial?.diffuse.contents = UIColor.white
    ring.firstMaterial?.lightingModel = .constant

    let dot = SCNSphere(radius: 0.005)
    dot.firstMaterial?.diffuse.contents = UIColor(red: 0.98, green: 0.80, blue: 0.08, alpha: 1.0)
    dot.firstMaterial?.lightingModel = .constant

    let container = SCNNode()
    let ringNode = SCNNode(geometry: ring)
    let dotNode = SCNNode(geometry: dot)
    container.addChildNode(ringNode)
    container.addChildNode(dotNode)
    container.isHidden = true
    sceneView.scene.rootNode.addChildNode(container)
    reticleNode = container
  }

  private func startARSession() {
    guard ARWorldTrackingConfiguration.isSupported else { return }
    let config = ARWorldTrackingConfiguration()
    config.planeDetection = [.horizontal, .vertical]
    config.environmentTexturing = .automatic

    // Activar LiDAR automáticamente en modelos iPhone Pro
    if ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth) {
      config.frameSemantics.insert(.sceneDepth)
      hasLiDAR = true
    }
    if ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh) {
      config.sceneReconstruction = .mesh
      hasLiDAR = true
    }

    sceneView.session.run(config, options: [.resetTracking, .removeExistingAnchors])
  }

  // MARK: - Raycast 60fps (idéntico al motor de la app oficial Medidas de iOS)

  private func performCenterRaycast() -> SIMD3<Float>? {
    let center = CGPoint(x: sceneView.bounds.midX, y: sceneView.bounds.midY)

    // 1. Prioridad máxima: geometría real de plano o malla LiDAR
    if let query = sceneView.raycastQuery(from: center, allowing: .existingPlaneGeometry, alignment: .any),
       let result = sceneView.session.raycast(query).first {
      let col = result.worldTransform.columns.3
      return SIMD3<Float>(col.x, col.y, col.z)
    }

    // 2. Respaldo: plano estimado por ARKit (mientras escanea la superficie)
    if let query = sceneView.raycastQuery(from: center, allowing: .estimatedPlane, alignment: .any),
       let result = sceneView.session.raycast(query).first {
      let col = result.worldTransform.columns.3
      return SIMD3<Float>(col.x, col.y, col.z)
    }

    return nil
  }

  nonisolated public func renderer(_ renderer: SCNSceneRenderer, updateAtTime time: TimeInterval) {
    DispatchQueue.main.async { [weak self] in
      guard let self = self else { return }
      self.updateLiveMeasurement(time: time)
    }
  }

  private func updateLiveMeasurement(time: TimeInterval) {
    guard let rawHit = performCenterRaycast() else {
      currentHitPosition = nil
      reticleNode?.isHidden = true
      liveLineNode?.removeFromParentNode()
      liveLineNode = nil
      emitUpdateIfNeeded(time: time, surfaceFound: false, liveDistance: nil, angleDeg: nil, isSquare90: false)
      return
    }

    // Aplicar imán de escuadra 90° en 3D si está activado y ya hay al menos 2 puntos
    let (aimPos, angleDeg, isSquare90) = applyOrthoSnapIfNeeded(rawTarget: rawHit)
    currentHitPosition = aimPos

    // Posicionar la retícula 3D en el mundo real
    reticleNode?.isHidden = false
    reticleNode?.position = SCNVector3(aimPos.x, aimPos.y, aimPos.z)

    // Feedback háptico al encajar exactamente en 90°
    if isSquare90 && !wasAtSquare90 {
      wasAtSquare90 = true
      let generator = UINotificationFeedbackGenerator()
      generator.notificationOccurred(.success)
    } else if !isSquare90 {
      wasAtSquare90 = false
    }

    // Línea amarilla/verde elástica en 3D desde el último punto anclado hasta la retícula
    var liveDist: Float? = nil
    if let last = anchorPositions.last {
      liveDist = simd_distance(last, aimPos)
      liveLineNode?.removeFromParentNode()
      let color = isSquare90
        ? UIColor(red: 0.13, green: 0.77, blue: 0.37, alpha: 1.0)
        : UIColor(red: 0.98, green: 0.80, blue: 0.08, alpha: 1.0)
      let line = make3DLineNode(from: last, to: aimPos, radius: 0.003, color: color)
      sceneView.scene.rootNode.addChildNode(line)
      liveLineNode = line
    }

    emitUpdateIfNeeded(
      time: time,
      surfaceFound: true,
      liveDistance: liveDist,
      angleDeg: angleDeg,
      isSquare90: isSquare90
    )
  }

  private func emitUpdateIfNeeded(
    time: TimeInterval,
    surfaceFound: Bool,
    liveDistance: Float?,
    angleDeg: Float?,
    isSquare90: Bool
  ) {
    if time - lastUpdateTimestamp < 0.06 { return }
    lastUpdateTimestamp = time

    var payload: [String: Any] = [
      "surfaceFound": surfaceFound,
      "isSquare90": isSquare90,
      "hasLiDAR": hasLiDAR,
      "pointCount": anchorPositions.count
    ]
    if let d = liveDistance { payload["liveDistanceM"] = Double(d) }
    if let a = angleDeg { payload["angleDeg"] = Double(a) }
    onMeasureUpdate(payload)
  }

  // MARK: - Imán 90° en 3D y Escuadra Láser Verde sobre el piso/pared

  private func applyOrthoSnapIfNeeded(rawTarget: SIMD3<Float>) -> (SIMD3<Float>, Float?, Bool) {
    guard anchorPositions.count >= 2 else {
      return (rawTarget, nil, false)
    }

    let pPrev = anchorPositions[anchorPositions.count - 2]
    let pCurr = anchorPositions[anchorPositions.count - 1]

    // Vector de la pared anterior en plano horizontal XZ
    let v1 = SIMD2<Float>(pCurr.x - pPrev.x, pCurr.z - pPrev.z)
    let v2 = SIMD2<Float>(rawTarget.x - pCurr.x, rawTarget.z - pCurr.z)
    let len1 = simd_length(v1)
    let len2 = simd_length(v2)
    guard len1 > 0.02, len2 > 0.02 else {
      return (rawTarget, nil, false)
    }

    let u1 = v1 / len1
    let u2 = v2 / len2
    let dotVal = max(-1.0, min(1.0, simd_dot(-u1, u2)))
    let angleDeg = acos(dotVal) * (180.0 / .pi)
    let diff90 = abs(angleDeg - 90.0)
    let isNear90 = diff90 <= 6.0

    if snapOrtho && isNear90 {
      // Proyectar sobre la perpendicular exacta a la pared anterior manteniendo Y del punto actual
      let perpLeft = SIMD2<Float>(-u1.y, u1.x)
      let side: Float = simd_dot(v2, perpLeft) >= 0 ? 1.0 : -1.0
      let dir = perpLeft * side
      let snappedPos = SIMD3<Float>(
        pCurr.x + dir.x * len2,
        pCurr.y,
        pCurr.z + dir.y * len2
      )
      return (snappedPos, 90.0, true)
    }

    return (rawTarget, angleDeg, diff90 <= 1.2)
  }

  /// Proyecta un rayo láser verde 3D en el mundo real a exactos 90° desde la última esquina
  private func updateSquareLaserGuides() {
    laserGuideNode?.removeFromParentNode()
    laserGuideNode = nil

    guard showLaserSquare, anchorPositions.count >= 2 else { return }

    let pPrev = anchorPositions[anchorPositions.count - 2]
    let pCurr = anchorPositions[anchorPositions.count - 1]
    let v1 = SIMD2<Float>(pCurr.x - pPrev.x, pCurr.z - pPrev.z)
    let len1 = simd_length(v1)
    guard len1 > 0.02 else { return }

    let u1 = v1 / len1
    let perp = SIMD2<Float>(-u1.y, u1.x)
    let rayLength: Float = 6.0 // 6 metros de guía láser verde a cada lado

    let endA = SIMD3<Float>(pCurr.x + perp.x * rayLength, pCurr.y, pCurr.z + perp.y * rayLength)
    let endB = SIMD3<Float>(pCurr.x - perp.x * rayLength, pCurr.y, pCurr.z - perp.y * rayLength)

    let group = SCNNode()
    let laserColor = UIColor(red: 0.13, green: 0.85, blue: 0.42, alpha: 0.72)
    group.addChildNode(make3DLineNode(from: pCurr, to: endA, radius: 0.0022, color: laserColor))
    group.addChildNode(make3DLineNode(from: pCurr, to: endB, radius: 0.0022, color: laserColor))

    sceneView.scene.rootNode.addChildNode(group)
    laserGuideNode = group
  }

  // MARK: - Acciones llamadas desde React Native

  func addPointAtReticle() -> [String: Any] {
    guard let hit = currentHitPosition else {
      return ["ok": false, "reason": "no_surface"]
    }

    let impact = UIImpactFeedbackGenerator(style: .medium)
    impact.impactOccurred()

    // Crear ancla 3D fija en el mundo ARKit
    var transform = matrix_identity_float4x4
    transform.columns.3 = SIMD4<Float>(hit.x, hit.y, hit.z, 1.0)
    let arAnchor = ARAnchor(transform: transform)
    sceneView.session.add(anchor: arAnchor)

    // Esfera blanca/amarilla fija en el punto 3D
    let sphere = SCNSphere(radius: 0.011)
    sphere.firstMaterial?.diffuse.contents = UIColor.white
    sphere.firstMaterial?.lightingModel = .constant
    let node = SCNNode(geometry: sphere)
    node.position = SCNVector3(hit.x, hit.y, hit.z)
    sceneView.scene.rootNode.addChildNode(node)

    if let prev = anchorPositions.last {
      let segColor = UIColor(red: 0.98, green: 0.80, blue: 0.08, alpha: 1.0)
      let segNode = make3DLineNode(from: prev, to: hit, radius: 0.0038, color: segColor)
      sceneView.scene.rootNode.addChildNode(segNode)
      segmentNodes.append(segNode)
    }

    anchorPositions.append(hit)
    anchorNodes.append(node)
    updateSquareLaserGuides()
    emitPointsChanged()

    return [
      "ok": true,
      "count": anchorPositions.count
    ]
  }

  func undoLastPoint() {
    guard !anchorPositions.isEmpty else { return }
    anchorPositions.removeLast()
    anchorNodes.popLast()?.removeFromParentNode()
    if !segmentNodes.isEmpty {
      segmentNodes.popLast()?.removeFromParentNode()
    }
    if anchorPositions.isEmpty {
      liveLineNode?.removeFromParentNode()
      liveLineNode = nil
    }
    updateSquareLaserGuides()
    emitPointsChanged()
  }

  func clearAllPoints() {
    anchorPositions.removeAll()
    anchorNodes.forEach { $0.removeFromParentNode() }
    anchorNodes.removeAll()
    segmentNodes.forEach { $0.removeFromParentNode() }
    segmentNodes.removeAll()
    liveLineNode?.removeFromParentNode()
    liveLineNode = nil
    laserGuideNode?.removeFromParentNode()
    laserGuideNode = nil
    emitPointsChanged()
  }

  /// Exporta los puntos 3D de ARKit proyectados al plano horizontal 2D (X, Y en metros, origen en P1)
  func exportPlanPoints2D() -> [[String: Any]] {
    guard let origin = anchorPositions.first else { return [] }
    return anchorPositions.enumerated().map { (idx, p) in
      return [
        "x": Double(p.x - origin.x),
        "y": Double(-(p.z - origin.z)),
        "label": "P\(idx + 1)"
      ]
    }
  }

  private func emitPointsChanged() {
    onPointsChanged([
      "points": exportPlanPoints2D()
    ])
  }

  // MARK: - Helper de geometría 3D (cilindro entre dos puntos 3D)

  private func make3DLineNode(
    from start: SIMD3<Float>,
    to end: SIMD3<Float>,
    radius: CGFloat,
    color: UIColor
  ) -> SCNNode {
    let vector = end - start
    let length = simd_length(vector)
    guard length > 0.0005 else { return SCNNode() }

    let cylinder = SCNCylinder(radius: radius, height: CGFloat(length))
    cylinder.firstMaterial?.diffuse.contents = color
    cylinder.firstMaterial?.lightingModel = .constant

    let node = SCNNode(geometry: cylinder)
    node.position = SCNVector3(
      (start.x + end.x) / 2,
      (start.y + end.y) / 2,
      (start.z + end.z) / 2
    )
    node.look(at: SCNVector3(end.x, end.y, end.z), up: sceneView.scene.rootNode.worldUp, localFront: SCNVector3(0, 1, 0))
    return node
  }
}
