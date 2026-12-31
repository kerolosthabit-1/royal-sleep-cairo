-- Fix: remove duplicate Pinchty + add 2 miltoniyat pillows overwritten by name collision
delete from public.products where id = '71c4ad36-4989-4c42-89c2-0af2aceb6207' and name = 'Pinchty 30 سم — سوست منفصلة';

insert into public.products (name, category, category_label, tagline, price, sizes, is_active, sort_order, stock_status)
select 'وسادة كابتونية (مقاسات)', 'pillows', 'مخدات', 'مخدة ميلتونيات — متوفرة بمقاسات 90 إلى 200 سم — مقاسات 90 إلى 200 سم', 340, array['{"label":"90 سم","price":340,"qty":null}','{"label":"100 سم","price":375,"qty":null}','{"label":"110 سم","price":415,"qty":null}','{"label":"120 سم","price":450,"qty":null}','{"label":"130 سم","price":490,"qty":null}','{"label":"140 سم","price":525,"qty":null}','{"label":"150 سم","price":565,"qty":null}','{"label":"160 سم","price":600,"qty":null}','{"label":"170 سم","price":640,"qty":null}','{"label":"180 سم","price":675,"qty":null}','{"label":"190 سم","price":715,"qty":null}','{"label":"200 سم","price":750,"qty":null}']::text[], true, 310, 'in_stock'
where not exists (select 1 from public.products where lower(trim(name)) = lower(trim('وسادة كابتونية (مقاسات)')));

insert into public.products (name, category, category_label, tagline, price, sizes, is_active, sort_order, stock_status)
select 'وسادة سادة (مقاسات)', 'pillows', 'مخدات', 'مخدة ميلتونيات — متوفرة بمقاسات 90 إلى 200 سم — مقاسات 90 إلى 200 سم', 315, array['{"label":"90 سم","price":315,"qty":null}','{"label":"100 سم","price":350,"qty":null}','{"label":"110 سم","price":385,"qty":null}','{"label":"120 سم","price":420,"qty":null}','{"label":"130 سم","price":455,"qty":null}','{"label":"140 سم","price":490,"qty":null}','{"label":"150 سم","price":525,"qty":null}','{"label":"160 سم","price":560,"qty":null}','{"label":"170 سم","price":595,"qty":null}','{"label":"180 سم","price":630,"qty":null}','{"label":"190 سم","price":665,"qty":null}','{"label":"200 سم","price":700,"qty":null}']::text[], true, 320, 'in_stock'
where not exists (select 1 from public.products where lower(trim(name)) = lower(trim('وسادة سادة (مقاسات)')));

select count(*) as total_products, count(*) filter (where is_active) as active_products from public.products;
