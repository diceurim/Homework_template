const Engine = Matter.Engine;
const Bodies = Matter.Bodies;
const Composite = Matter.Composite;
const Body = Matter.Body;

// 엔진 객체 생성
let engine;
let mybubble; //버블 객체
let bubbles = []; //버블 객체들이 담길 배열
let wind = 0;
let t = 0;
let windForce = 0;
let firstX = 0;

function setup() {
  createCanvas(windowWidth, windowHeight);
  rectMode(CENTER);
  // Matter setting
  engine = Engine.create();
  engine.gravity.y = -1;
  engine.gravity.scale = 0.001;
  // engine.gravity.x = 1;
  // walls
  let margin = 20;
  Composite.add(engine.world, [
    Bodies.rectangle(width / 2, height - margin, width, margin, {
      isStatic: true,
    }),
    //Bodies.rectangle(width / 2, margin, width, margin, { isStatic: true }),
    Bodies.rectangle(margin, height / 2, margin, height, { isStatic: true }),
    Bodies.rectangle(width - margin, height / 2, margin, height, {
      isStatic: true,
    }),
  ]);
  ///////////////////////////// Bubble
  mybubble = new Bubble(0, 0, 50);
}

function draw() {
  background(0);
  Engine.update(engine);
  ///////////////////////////// Wind
  // sin() : -1 ~ 1
  // noise() : random 0~1
  // wind = sin(t) * noise(t);
  // t += 0.02;
  // engine.gravity.x = wind;

  ///////////////////////////// Bubble
  mybubble.display();
  for (let b of bubbles) {
    b.display();
    b.checkDeath();
  }
  for(let i = bubbles.length-1; i>= 0; i--){
    if(bubbles[i].death === true){
      bubbles.splice(i, 1);
    }
  }

  if (mouseIsPressed === true) {
    bubbles.push(new Bubble(mouseX, mouseY, random(5, 20)));
  }
  /////////// check body count
  let count = Composite.allBodies(engine.world).length;
  print(bubbles.length + ", " + count);
}

function mouseReleased() {
  // 터치 시작-끝 거리 계산
  let dx = mouseX - firstX;
  // print(dx);
  // 거리를 바람의값으로 맵핑 계산
  windForce = map(dx, -width, width, -0.08, 0.08);
  // 배열의 모든 버블 객체의
  for (let b of bubbles) {
    // 바디에
    let bd = b.body;
    // 힘/임펄스 적용하기
    Body.applyForce(bd, bd.position, { x: windForce, y: 0 });
  }
}

// 1번만 실행
function mousePressed() {
  firstX = mouseX;
  bubbles.push(new Bubble(mouseX, mouseY, random(5, 20)));
}
