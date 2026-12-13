Pod::Spec.new do |s|
  s.name           = 'ARKitMeasure'
  s.version        = '1.0.0'
  s.summary        = 'Native iOS ARKit + LiDAR precision measurement and 90-degree construction square module'
  s.description    = 'Replicates Apple Measure with 6-DOF world tracking, LiDAR mesh raycasting, 3D anchors, and a live 90-degree green laser square guide.'
  s.author         = 'Escuadra Pro'
  s.homepage       = 'https://escuadrapro.local'
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'ARKit', 'SceneKit', 'UIKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
