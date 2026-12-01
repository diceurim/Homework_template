const Engine = Matter.Engine;
const Bodies = Matter.Bodies;
const Composite = Matter.Composite;

let engine;

// 주사위 이미지 6장
let diceImages = [];

// 주사위 객체
let dice;


// =====================================================
// 이미지 미리 불러오기
// =====================================================

function preload() {

  diceImages[0] = loadImage("images/dice1.png");
  diceImages[1] = loadImage("images/dice2.png");
  diceImages[2] = loadImage("images/dice3.png");
  diceImages[3] = loadImage("images/dice4.png");
  diceImages[4] = loadImage("images/dice5.png");
  diceImages[5] = loadImage("images/dice6.png");

}


// =====================================================
// 처음 한 번 실행
// =====================================================

function setup() {

  createCanvas(
    windowWidth,
    windowHeight
  );


  // ---------------------------
  // Matter Engine
  // ---------------------------

  engine = Engine.create();

  engine.gravity.x = 0;
  engine.gravity.y = 1;
  engine.gravity.scale = 0.001;


  // ---------------------------
  // 화면 벽
  // ---------------------------

  let wallThickness = 80;


  let floor = Bodies.rectangle(
    width / 2,
    height - wallThickness / 2,
    width,
    wallThickness,
    {
      isStatic: true
    }
  );


  let ceiling = Bodies.rectangle(
    width / 2,
    wallThickness / 2,
    width,
    wallThickness,
    {
      isStatic: true
    }
  );


  let leftWall = Bodies.rectangle(
    wallThickness / 2,
    height / 2,
    wallThickness,
    height,
    {
      isStatic: true
    }
  );


  let rightWall = Bodies.rectangle(
    width - wallThickness / 2,
    height / 2,
    wallThickness,
    height,
    {
      isStatic: true
    }
  );


  Composite.add(
    engine.world,
    [
      floor,
      ceiling,
      leftWall,
      rightWall
    ]
  );


  // ---------------------------
  // 주사위 생성
  // ---------------------------

  dice = new Dice(
    width / 2,
    height / 2 - 150,
    120
  );

}


// =====================================================
// 계속 반복
// =====================================================

function draw() {

  background("#d1d1d1");


  // Matter 물리 계산
  Engine.update(engine);


  // 주사위 표시
  dice.display();


  // 주사위 rolling 상태 업데이트
  dice.update();

}


// =====================================================
// 마우스 클릭
// =====================================================

function mousePressed() {

  dice.roll();

}


// =====================================================
// 모바일 터치
// =====================================================

function touchStarted() {

  dice.roll();

  // iOS 기본 터치동작 방지
  return false;

}


// =====================================================
// 창 크기가 바뀌었을 때
// =====================================================

function windowResized() {

  resizeCanvas(
    windowWidth,
    windowHeight
  );

}