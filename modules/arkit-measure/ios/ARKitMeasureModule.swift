import ExpoModulesCore

public class ARKitMeasureModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ARKitMeasure")

    View(ARKitMeasureView.self) {
      Events("onMeasureUpdate", "onPointsChanged")

      Prop("snapOrtho") { (view: ARKitMeasureView, enabled: Bool) in
        view.snapOrtho = enabled
      }

      Prop("showLaserSquare") { (view: ARKitMeasureView, enabled: Bool) in
        view.showLaserSquare = enabled
      }

      Prop("unit") { (view: ARKitMeasureView, unit: String) in
        view.unit = unit
      }

      AsyncFunction("addPoint") { (view: ARKitMeasureView) -> [String: Any] in
        return view.addPointAtReticle()
      }

      AsyncFunction("undoLastPoint") { (view: ARKitMeasureView) in
        view.undoLastPoint()
      }

      AsyncFunction("clearPoints") { (view: ARKitMeasureView) in
        view.clearAllPoints()
      }

      AsyncFunction("getPoints2D") { (view: ARKitMeasureView) -> [[String: Any]] in
        return view.exportPlanPoints2D()
      }
    }
  }
}
